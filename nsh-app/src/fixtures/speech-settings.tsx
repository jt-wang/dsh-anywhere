import { host, mount, signal, Text, View } from 'nsh'
import { DshError, type Dsh } from '../dsh.ts'
import { SpeechSettings, type SpeechCatalog } from '../speech-settings.tsx'
import { ActionSheetHost } from '../ui.tsx'

function App() {
  let listener: ((value: unknown) => void) | undefined
  const trace = signal(''), lost = signal(false)
  const params = host.params as { failure?: string; multiple?: boolean; space?: string; viewOnly?: boolean } | undefined
  let reads = 0
  let failure = params?.failure
  const catalog: SpeechCatalog = {
    maxAudioBytes: 4194304, maxDurationSeconds: 120,
    selection: { providerId: 'local', language: 'auto' },
    providers: [{ id: 'local', name: 'SenseVoice · synthetic state', location: 'host-local', languages: ['auto', 'en', 'zh'], downloadSources: ['https://huggingface.co', 'https://hf-mirror.com'], preparation: { phase: 'unprepared' } }],
  }
  catalog.providers.push({ id: 'cloud', name: 'Synthetic cloud provider', location: 'cloud', languages: ['auto'], preparation: { phase: 'ready' } })
  if (params?.multiple) catalog.providers.push({ id: 'alternate', name: 'Alternate local provider', location: 'host-local', languages: ['fr'], preparation: { phase: 'ready' } })
  const client: Pick<Dsh, 'rpc' | 'stream' | 'companion'> = {
    companion: async <T,>(method: string) => {
      if (method !== 'speech/storage' || params?.space === 'unknown') throw new DshError('http/404', '')
      if (params?.space === 'vad' || params?.space === 'configured') return { folder: '/downloads', modelDirectory: '/models', vadConfigured: params.space === 'configured', freeBytes: params.space === 'configured' ? 0 : reads++ ? 2e6 : 2e6 - 1 } as T
      return { folder: '~/example-models', freeBytes: params?.space === 'low' && !reads++ ? 5e8 : 1e9 } as T
    },
    stream: (_method, _args, receive) => { listener = receive; return () => { listener = undefined } },
    rpc: async <T,>(method: string, args: any) => {
      if (method === 'speech/catalog') { if (failure) throw new DshError(failure, ''); return JSON.parse(JSON.stringify(catalog)) as T }
      trace.set(`${trace()}${method}:${JSON.stringify(args)}\n`)
      if (method === 'pluginManager/listBundles') return [{ name: '@deepseek-ai/dsh-experimental-voice-input-bundle', enabled: false }] as T
      if (method === 'pluginManager/setBundleEnabled') { failure = undefined; return { application: 'applied' } as T }
      if (method === 'speech/configure') Object.assign(catalog.selection, args.patch)
      else if (method === 'speech/prepare') catalog.providers[0].preparation = { phase: 'downloading', completedBytes: 120000000, totalBytes: 241357257 }
      else if (method === 'speech/cancelPreparation') catalog.providers[0].preparation = { phase: 'cancelled' }
      listener?.(JSON.parse(JSON.stringify(catalog)))
      if (lost()) throw new Error('Synthetic lost acknowledgement')
      return null as T
    },
  }
  host.on('fixture.failed', value => {
    catalog.providers[0].preparation = { phase: 'failed', message: 'Synthetic untranslated message', download: value as NonNullable<SpeechCatalog['providers'][number]['preparation']['download']> }
    listener?.(JSON.parse(JSON.stringify(catalog)))
  })
  return <View class="flex-1 bg-background p-4 pt-[env(safe-area-inset-top)] gap-2">
    <View role="button" testID="speech-online" onPress={() => { failure = undefined }}><Text>Restore connection</Text></View>
    <View role="button" testID="speech-lost" onPress={() => lost.set(!lost())}><Text>Toggle lost acknowledgement</Text></View>
    {/* DSH 0.2.3-alpha.3's sign-in state and a phase this app does not know, as the computer would report them. */}
    <View role="button" testID="speech-signed-out" onPress={() => { catalog.providers[0].preparation = { phase: 'unavailable', reason: 'sign-in-required' }; listener?.(JSON.parse(JSON.stringify(catalog))) }}><Text>Computer signed out</Text></View>
    <View role="button" testID="speech-unknown" onPress={() => { catalog.providers[0].preparation = { phase: 'paused-by-host' }; listener?.(JSON.parse(JSON.stringify(catalog))) }}><Text>Unknown phase</Text></View>
    <SpeechSettings client={() => client} control={() => !params?.viewOnly} />
    <Text testID="speech-trace" class="text-muted-foreground text-[11px]">{trace()}</Text>
    <ActionSheetHost />
  </View>
}
mount(App)
