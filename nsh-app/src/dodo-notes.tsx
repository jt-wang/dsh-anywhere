import { cleanup, effect, keyboardFrame, safeAreaInsets, Scroll, signal, Text, untracked, View, windowSize, type ViewRef } from 'nsh'
import { Input, NavPage } from 'nsh/base'
import { copyText } from './copy.tsx'
import { readNotes, undoNote, writeNote, type NoteChange, type NoteFile, type NoteName } from './dodo.ts'
import { dodoWords } from './dodo-strings.ts'
import { mayChangeDodo } from './dodo.tsx'
import { TextTabs } from './progress.tsx'
import { connection, control } from './state.ts'
import { readable, S } from './strings.ts'
import { BottomSheet, chooseAction, Grabber } from './ui.tsx'

const words = () => dodoWords().note
const nameOf = (file: NoteName) => file === 'AGENTS.md' ? words().instructions : words().memory
const caption = 'text-muted-foreground text-[13px] leading-[18px]'
const offline = () => connection() === 'offline'
const conflict = (e: unknown) => (e as { code?: string }).code === 'conflict'

// Wired only by the Dodo fixture; nsh/test has no bounds API.
export const noteUsageProbe: { ref?: (node: ViewRef) => void } = {}

export function DodoNotesPage(props: { file?: NoteName; onBack: () => void }) {
  const tab = signal<NoteName>(props.file ?? 'AGENTS.md')
  const files = signal<NoteFile[]>([]), drafts = signal<Partial<Record<NoteName, string>>>({})
  const error = signal(''), loading = signal(false), saving = signal(false)
  const insets = safeAreaInsets()
  const file = () => files().find(f => f.name === tab())
  const readonly = () => control() !== true
  const text = () => (readonly() ? undefined : drafts()[tab()]) ?? file()?.content ?? ''
  const dirty = () => !!file() && text() !== file()?.content
  const unsaved = () => files().some(f => drafts()[f.name] !== undefined && drafts()[f.name] !== f.content)
  const canSave = () => dirty() && mayChangeDodo() && !saving()
  const clearDraft = (name: NoteName) => drafts.update(d => ({ ...d, [name]: undefined }))
  let active = true, asking = false
  cleanup(() => { active = false })

  const load = async (reset?: NoteName) => {
    loading.set(true); error.set('')
    try {
      const latest = await readNotes()
      if (reset) {
        // Reload one file without silently rebasing an unsaved draft in the other tab.
        const next = latest.find(f => f.name === reset)!
        files.update(items => items.map(item => item.name === reset ? next : item))
        clearDraft(reset)
      } else files.set(latest)
    } catch (e) { error.set(readable(e)) } finally { loading.set(false) }
  }
  effect(() => {
    if (connection() === 'online') untracked(() => { if (!files().length && !loading() && !error()) void load() })
  })

  const change = async (undo = false) => {
    const current = file()
    if (!current || !mayChangeDodo() || saving() || (undo ? dirty() || !current.change : !dirty())) return
    const value = text()
    saving.set(true); error.set('')
    try {
      const next = undo ? await undoNote(current.name, current.change!) : await writeNote(current.name, current.version, value)
      files.update(items => items.map(item => item.name === next.name ? next : item))
      clearDraft(next.name)
    } catch (e) {
      if (!active) return
      if (conflict(e) && !undo) {
        const choice = await chooseAction({ title: words().changed, message: words().conflict,
          actions: [{ id: 'reload', label: words().reload }, { id: 'keep', label: words().keep }] })
        if (choice === 'reload' && active) {
          if (await copyText(value)) await load(current.name)
          else error.set(words().copyFailed)
        }
      } else if (conflict(e)) {
        await load(current.name)
        if (active && !error()) error.set(words().changed)
      } else {
        const message = (e as { code?: string }).code === 'too_large'
          ? current.name === 'AGENTS.md' ? words().instructionsLimit : words().memoryLimit : readable(e)
        await chooseAction({ title: nameOf(current.name), message, actions: [] })
      }
    } finally { saving.set(false) }
  }

  const back = async () => {
    if (!unsaved() || asking || saving()) return
    asking = true
    try {
      const action = await chooseAction({ title: words().discardQuestion, actions: [
        { id: 'discard', label: words().discard, destructive: true }, { id: 'keep', label: words().keep },
      ] })
      if (active && action === 'discard') props.onBack()
    } finally { asking = false }
  }
  const usage = (f: NoteFile) => {
    const template = f.name === 'AGENTS.md' ? words().instructionsUsage : words().memoryUsage
    return template.replace('{used}', String(Math.round([...text()].length / f.limit * 100)))
  }

  return <NavPage title={words().title} headerClass="bg-background text-foreground tint-foreground" class="bg-background" popOnBack={!unsaved() && !saving()} onBackPress={() => void back()}
    headerRight={readonly() ? undefined : <View role="button" testID="notes-save" accessibilityState={{ disabled: !canSave() }}
      onPress={() => { if (canSave()) void change() }} class="min-h-[36px] px-2 justify-center active:opacity-60">
      <Text class={`text-[15px] font-medium ${canSave() ? 'text-foreground' : 'text-muted-foreground'}`}>{words().save}</Text>
    </View>}>
    <View class="flex-1 pb-[env(keyboard-inset-height)]">
      <View class="flex-1 px-5 pt-3 gap-3" style={{ paddingBottom: 8 + (keyboardFrame().height > 0 ? 0 : insets().bottom) }}>
        <TextTabs tab={tab} onTab={next => tab.set(next)} items={[
          { id: 'AGENTS.md', label: () => words().instructions, testID: 'notes-tab-instructions' },
          { id: 'MEMORY.md', label: () => words().memory, testID: 'notes-tab-memory' },
        ]} />
        <Text class={caption}>{tab() === 'AGENTS.md' ? words().instructionsHelp : words().memoryHelp}</Text>
        <If when={file()} else={<View class="flex-1 justify-center items-center gap-3">
          <Text class={caption}>{offline() ? '' : error() || S.loading}</Text>
          <If when={error() && !offline()}><View role="button" onPress={() => void load()} class="py-3 active:opacity-60"><Text class="text-foreground text-[15px] font-medium">{S.retry}</Text></View></If>
        </View>}>
          <Input readonly={readonly() || saving()} multiline submitBehavior="newline" testID="notes-editor" accessibilityLabel={nameOf(tab())}
            value={text()} onChange={e => { if (!readonly() && !saving()) drafts.update(d => ({ ...d, [tab()]: e.value })) }}
            class="flex-1 bg-transparent focus:bg-transparent text-foreground text-[15px] leading-[22px]" />
          <If when={error() && !offline()}><Text class={caption}>{error()}</Text></If>
          <If when={!readonly() && !offline()}>
            <View testID="notes-usage" ref={noteUsageProbe.ref} class="min-h-[44px] flex-row items-center justify-between gap-3">
              <Text class={caption}>{usage(file()!)}</Text>
              <If when={file()?.change && !dirty() && mayChangeDodo() && !saving()}>
                <View role="button" testID="notes-undo-last" class="min-h-[44px] justify-center active:opacity-60" onPress={() => void change(true)}>
                  <Text class="text-foreground text-[14px] font-medium">{words().undoLast}</Text>
                </View>
              </If>
            </View>
          </If>
        </If>
        <If when={readonly()}><Text testID="notes-readonly" class={caption}>{dodoWords().readOnly}</Text></If>
        <If when={offline()}><Text class={caption}>{dodoWords().offline}</Text></If>
      </View>
    </View>
  </NavPage>
}

export function NoteChangeSheet(props: { change: () => NoteChange | undefined; onClose: () => void; onOpen: (file: NoteName) => void }) {
  const checked = signal<NoteChange | undefined>(undefined), saving = signal(false), error = signal('')
  const insets = safeAreaInsets()
  let displayed: NoteChange | undefined
  const change = () => props.change() ?? displayed
  effect(() => {
    const current = props.change()
    untracked(() => { checked.set(undefined); error.set('') })
    if (!current) return
    displayed = current
    if (!mayChangeDodo()) return
    let valid = true
    cleanup(() => { valid = false })
    void readNotes().then(files => {
      if (valid && files.some(f => f.name === current.file && f.change === current.change)) checked.set(current)
    }, e => { if (valid) error.set(readable(e)) })
  })
  const canUndo = () => !!props.change() && checked() === props.change() && mayChangeDodo() && !saving()
  const undo = async () => {
    if (!canUndo()) return
    const current = props.change()!
    saving.set(true); error.set('')
    try { await undoNote(current.file, current.change); if (props.change() === current) props.onClose() }
    catch (e) {
      if (props.change() !== current) return
      if (conflict(e)) checked.set(undefined)
      error.set(conflict(e) ? words().changed : readable(e))
    } finally { saving.set(false) }
  }
  return <BottomSheet open={!!props.change()} onOpenChange={e => { if (!e.open) props.onClose() }}>
    <View testID="notes-change-sheet" class="px-5 pt-[10px] gap-2" style={{ paddingBottom: insets().bottom + 8 }}>
      <Grabber />
      <Text class="text-foreground text-[15px] font-medium">{change() && nameOf(change()!.file)}</Text>
      <Scroll style={{ maxHeight: Math.round(windowSize().height * 0.48) }}>
        {change()?.removed.map(line => <Text class="text-muted-foreground text-[14px] leading-[21px] line-through">{`− ${line}`}</Text>)}
        {change()?.added.map(line => <Text class="text-foreground text-[14px] leading-[21px]">{`+ ${line}`}</Text>)}
        <If when={change()?.more}><Text class={caption}>{change()?.more}</Text></If>
      </Scroll>
      <If when={error()}><Text class={caption}>{error()}</Text></If>
      <If when={canUndo()}><View role="button" testID="notes-undo" class="self-start rounded-full border border-border px-4 min-h-[36px] justify-center active:bg-secondary" onPress={() => void undo()}>
        <Text class="text-foreground text-[14px] font-medium">{words().undo}</Text>
      </View></If>
      <View role="button" testID="notes-open" class="self-start min-h-[44px] justify-center active:opacity-60" onPress={() => { const current = props.change(); if (current && !saving()) props.onOpen(current.file) }}>
        <Text class="text-foreground text-[14px] font-medium">{words().open}</Text>
      </View>
    </View>
  </BottomSheet>
}
