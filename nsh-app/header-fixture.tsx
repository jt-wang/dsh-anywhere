// The whole app on a linked phone in one connection state (src/fixtures/header/fake.ts), with the app's own grants
// and fonts, for src/header.test.tsx on every target. It sits beside App.tsx because a device host loads the fonts
// nsh.json names only for an entry in this folder.
import './src/fixtures/cached/socket.ts'
import './src/fixtures/header/fake.ts'
import './App.tsx'
import { keymap, platform, Storage } from 'nsh'

Storage.setItem('header-platform', platform.os)
// The Android probe in tools/header-check.sh presses F12 when it has finished with a marker.
let acks = 0
keymap.bind('f12', () => Storage.setItem('header-probe-acks', String(++acks)), { when: 'always' })
