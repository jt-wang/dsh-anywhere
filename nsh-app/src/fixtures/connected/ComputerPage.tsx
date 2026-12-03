// Mount the real page directly: the Computer settings list hides its rows when settings/describe is down.
import '../cached/socket.ts'
import { host, mount } from 'nsh'
import { ComputerPage, type ComputerPageId } from '../../computer-settings.tsx'
import { createComputerStore } from '../../computer-settings.ts'
import { Dsh } from '../../dsh.ts'
import { ORIGIN } from '../computer-dsh.ts'

const client = new Dsh(ORIGIN, 'synthetic-device-token')
const store = createComputerStore(() => client)
const { page } = host.params as { page: ComputerPageId }
mount(() => <ComputerPage id={page} store={store} />)
