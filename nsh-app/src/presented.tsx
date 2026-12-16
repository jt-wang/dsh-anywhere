import { cleanup, effect, host, Image, Scroll, signal, Text, untracked, View } from 'nsh'
import { Dialog } from 'nsh/base'
import { base64, sizeLabel } from './attach.ts'
import { imageType, nameOf, typeLabel } from './files.ts'
import type { PresentedFile } from './fold.ts'
import { connection, dsh } from './state.ts'
import { S } from './strings.ts'
import { Icon } from './ui.tsx'
import { failure, modeFor, readImage, type ImagePreview, type Mode, type Stat } from './presented.ts'
import { presentedWords as words } from './presented-strings.ts'
import { CompanionUpdate, updateRevision, type UpdateOptions } from './companion-update.tsx'
import type { Info } from './companion-update.ts'

export function PresentedCard(props: UpdateOptions & { sessionId: string; file: PresentedFile }) {
  const f = props.file, ref = { sessionId: props.sessionId, seq: f.seq, index: f.index }
  const mode = signal<Mode>('loading'), stat = signal<Stat | undefined>(undefined), src = signal(''), viewer = signal(false)
  const ratio = signal(1.6), width = signal(300), viewport = signal({ width: 320, height: 480 }), busy = signal(false)
  const feedback = signal<'' | 'saved' | 'denied' | 'saveFailed' | 'shareFailed'>(''), attempt = signal(0)
  const name = () => stat()?.name ?? nameOf(f.path.replace(/\\/g, '/')), size = () => stat()?.bytes === undefined ? '' : sizeLabel(stat()!.bytes!)
  const description = () => (f.description ?? stat()?.description ?? '').replace(/\s*\([^()]*\)\s*$/, '').trim() || typeLabel(name()) || S.file
  const old = signal<Info | undefined>(undefined)
  let image: ImagePreview | undefined, generation = 0
  cleanup(() => { generation++; image?.release() })
  effect(() => { updateRevision(); if (untracked(old)) attempt.update(n => n + 1) })
  effect(() => {
    const gen = ++generation, online = connection() === 'online'; attempt()
    // Keep the update controls mounted across the expected loss of the socket.
    if (!online && untracked(old)) return
    viewer.set(false); feedback.set(''); src.set(''); stat.set(undefined); image?.release(); image = undefined; busy.set(false)
    if (!online) { mode.set('offline'); return }
    mode.set('loading')
    untracked(async () => {
      try {
        const client = dsh(), info = await client.computer()
        if (gen !== generation) return
        if (!info.presented) { old.set(info); mode.set('old'); return }
        old.set(undefined)
        const meta = await client.companion<Stat>('presented/stat', ref)
        if (gen !== generation) return
        stat.set(meta)
        const next = modeFor(meta.name, meta.bytes)
        if (next !== 'image') { mode.set(next); return }
        const result = await readImage(client, ref, meta)
        if (gen !== generation) { if (typeof result !== 'string') result.release(); return }
        if (typeof result === 'string') { mode.set(result); return }
        image = result; src.set(result.url); mode.set('image')
      } catch (e) { if (gen === generation) mode.set(failure(e)) }
    })
  })
  async function send(save: boolean) {
    if (busy()) return
    const gen = generation; busy.set(true); feedback.set('')
    try {
      let data = image?.data
      if (!data) {
        try { data = (await dsh().companion<{ data: Uint8Array }>('presented/read', ref)).data }
        catch (e) { if (generation === gen) mode.set(failure(e)); return }
      }
      if (generation !== gen) return
      if (modeFor(name(), data.length) === 'large') { mode.set('large'); return }
      const mediaType = imageType(name()) ?? ({ ZIP: 'application/zip', PDF: 'application/pdf', TXT: 'text/plain' } as Record<string,string>)[typeLabel(name())] ?? 'application/octet-stream'
      await host.call(save ? 'presented.saveImage' : 'presented.share', { name: name(), mediaType, data: base64(data) })
      if (save && generation === gen) feedback.set('saved')
    } catch (e) { if (generation === gen) feedback.set(save ? String(e).includes('presented/denied') ? 'denied' : 'saveFailed' : 'shareFailed') }
    finally { if (gen === generation) busy.set(false) }
  }
  const message = () => {
    const m = mode()
    if (busy() || m === 'loading') return S.loading
    if (m === 'large') return words().large.replace('{size}', size() ? ` (${size()})` : '')
    return m === 'image' ? '' : words()[m]
  }
  const action = () => mode() === 'failed' ? S.retry : mode() === 'preview' ? words().share : ''
  const press = () => {
    if (busy()) return
    switch (mode()) {
      case 'image': feedback.set(''); viewer.set(true); break
      case 'other': case 'preview': void send(false); break
      case 'failed': attempt.update(n => n + 1); break
    }
  }
  const cardPressable = () => mode() === 'image' || mode() === 'other'
  const feedbackText = () => { const key = feedback(); return key ? words()[key] : '' }
  return <View class="gap-1">
    <View role={cardPressable() ? 'button' : undefined} testID={`presented-${f.index}`} accessibilityLabel={cardPressable() ? [name(), description(), message()].filter(Boolean).join(', ') : undefined} onPress={cardPressable() ? press : undefined} onLayout={e => width.set(e.bounds.size.width)} class="rounded-[12px] border border-border bg-card overflow-hidden">
      <If when={mode() === 'image'}><Image testID="presented-image" src={src()} accessibilityLabel={description()} onLoad={({ size }) => { if (size.height) ratio.set(size.width / size.height) }} onError={() => mode.set('failed')} class="w-full object-contain overflow-hidden" style={{ height: Math.min(320, width() / ratio()) }} /></If>
      <View class="flex-row gap-2 items-center p-3"><Icon name={imageType(name()) ? 'image' : 'file'} size={20} /><View class="flex-1 gap-1">
        <Text class="text-foreground text-[15px] font-medium">{name()}</Text>
        <Text class="text-muted-foreground text-[13px]">{description()}</Text>
        <If when={size()}><Text class="text-muted-foreground text-[13px]">{size()}</Text></If>
        <If when={message()}><Text class="text-muted-foreground text-[13px]">{message()}</Text></If>
        <If when={old()}><CompanionUpdate info={old()!} pin={props.pin} pollMs={props.pollMs} timeoutMs={props.timeoutMs} /></If>
        <If when={action()}>
          <View role="button" accessibilityLabel={action()} onPress={press} class="self-start px-4 min-h-[40px] rounded-[10px] bg-secondary items-center justify-center active:opacity-70">
            <Text class="text-foreground text-[15px] font-medium">{action()}</Text>
          </View>
        </If>
      </View></View>
    </View>
    <If when={!viewer() && feedbackText()}><Text class="text-destructive text-[13px]">{feedbackText()}</Text></If>
    <If when={viewer()}><Dialog presentation="fullScreen" class="flex-1 bg-black" onOpenChange={({ open }) => viewer.set(open)}>
      <View class="flex-1 bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <View class="flex-row items-center px-3"><Text class="flex-1 text-white text-[15px]">{name()}</Text><ViewerButton label={S.close} press={() => viewer.set(false)} /></View>
        <Scroll class="flex-1" minimumZoomScale={1} maximumZoomScale={5} centerContent onLayout={e => viewport.set(e.bounds.size)}>
          {/* NSH reports at least the viewport as scroll content, so center inside that box and let native Scroll zoom it. */}
          <View class="items-center justify-center shrink-0" style={viewport()}>
            <Image src={src()} accessibilityLabel={description()} class="object-contain" style={{ width: Math.min(viewport().width, viewport().height * ratio()), height: Math.min(viewport().height, viewport().width / ratio()) }} />
          </View>
        </Scroll>
        <If when={busy() || feedbackText()}><Text class="px-4 text-white text-[14px]">{busy() ? S.loading : feedbackText()}</Text></If>
        <View class="flex-row flex-wrap justify-center"><ViewerButton label={words().save} press={() => send(true)} /><ViewerButton label={words().share} press={() => send(false)} />
          <If when={feedback() === 'denied'}><ViewerButton label={S.settings} press={() => host.call('voice.settings')} /></If>
        </View>
      </View>
    </Dialog></If>
  </View>
}

function ViewerButton(props: { label: string; press: () => void }) {
  return <View role="button" accessibilityLabel={props.label} onPress={props.press} class="min-h-[44px] justify-center px-3 py-2"><Text class="text-white text-[15px] font-medium">{props.label}</Text></View>
}
