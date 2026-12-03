// The Plugins page's words (src/plugins.tsx) in the app's eight languages; any other language reads English.
const EN = {
  title: 'Plugins',
  row: 'Plugins on your computer',
  hint: 'Turn plugins on or off in DSH Desktop on your computer; a change applies there right away.',
  extensions: 'Extensions',
  more: 'More plugins',
  empty: 'DSH Desktop on your computer lists no plugins.',
  notInstalled: 'Not installed (available version: {version})',
  managed: 'Managed outside DSH Desktop',
  working: 'Changing on your computer…',
  restart: 'Done. Restart DSH Desktop on your computer to finish.',
  changeFailed: 'Your computer couldn’t make the change. Try again, or open Plugins in DSH Desktop to see why.',
  installTitle: 'Install {name}?',
  install: 'Install {name}',
  offTitle: 'Turn off {name}?',
  off: 'Turn off {name}',
  cancel: 'Keep it as it is',
  installBody: '{name} {version} downloads to DSH Desktop on your computer and turns on.', offBody: 'It stops working in DSH Desktop on your computer until you turn it on again.',
  known: { cua: ['Computer use', 'Lets tasks see and use your Mac’s screen (macOS only).'], voice: ['Voice input', 'Speak instead of typing; your computer transcribes it locally.'], review: ['Auto authorization review', 'A model checks each tool call against your request before it runs.'], market: ['Custom plugin indexes', 'Browse and install plugins from indexes you add.'] },
  reasons: { incompatible: 'This plugin doesn’t work with the DSH Desktop version on your computer. Update DSH Desktop, then try again.', platform: 'This plugin doesn’t run on your computer’s operating system.', required: 'DSH Desktop needs this plugin to manage plugins, so it stays on.', inUse: 'Other settings on your computer still use this plugin. Turn them off in DSH Desktop first.', running: 'This plugin is still running. Restart DSH Desktop on your computer, then try again.', gone: 'DSH Desktop on your computer no longer lists this plugin. Open this page again to refresh it.', offline: 'The phone couldn’t reach your computer. Check that it’s awake and DSH Desktop is open, then try again.' },
}
type Words = typeof EN
const ZH: Words = {
  title: '插件', row: '电脑上的插件',
  hint: '在这里开关电脑上 DSH Desktop 的插件，更改会立即在电脑上生效。',
  extensions: '扩展', more: '更多插件',
  empty: '电脑上的 DSH Desktop 没有列出插件。',
  notInstalled: '未安装（可安装版本：{version}）', managed: '在 DSH Desktop 之外管理',
  working: '正在电脑上更改…', restart: '已完成。请在电脑上重启 DSH Desktop 使更改生效。',
  changeFailed: '电脑没能完成更改。请重试，或在电脑上打开 DSH Desktop 的“插件”查看原因。',
  installTitle: '安装“{name}”？', install: '安装“{name}”',
  offTitle: '关闭“{name}”？', off: '关闭“{name}”', cancel: '保持不变',
  installBody: '“{name}”{version} 会下载到电脑上的 DSH Desktop 并开启。', offBody: '关闭后它在电脑上的 DSH Desktop 里停止工作，直到你重新开启。',
  known: { cua: ['Computer Use', '让任务查看并操作 Mac 的屏幕（仅限 macOS）。'], voice: ['语音输入', '用说话代替打字，由电脑在本机转写。'], review: ['自动授权审查', '每次调用工具前，由模型对照你的要求检查。'], market: ['自定义插件索引', '从你添加的插件索引中浏览和安装插件。'] },
  reasons: { incompatible: '这个插件与电脑上的 DSH Desktop 版本不兼容。请更新 DSH Desktop 后重试。', platform: '这个插件不支持电脑的操作系统。', required: 'DSH Desktop 管理插件时需要它，所以它不能关闭。', inUse: '电脑上还有其他设置在使用这个插件。请先在 DSH Desktop 里停用它们。', running: '这个插件还在运行。请在电脑上重启 DSH Desktop 后重试。', gone: '电脑上的 DSH Desktop 已不再列出这个插件。请重新打开本页刷新。', offline: '手机连不上电脑。请确认电脑没有休眠、DSH Desktop 已打开，然后重试。' },
}
const ZH_HANT: Words = {
  title: '外掛', row: '電腦上的外掛',
  hint: '在這裡開關電腦上 DSH Desktop 的外掛，變更會立即在電腦上生效。',
  extensions: '擴充功能', more: '更多外掛',
  empty: '電腦上的 DSH Desktop 沒有列出外掛。',
  notInstalled: '未安裝（可安裝版本：{version}）', managed: '在 DSH Desktop 之外管理',
  working: '正在電腦上變更…', restart: '已完成。請在電腦上重新啟動 DSH Desktop 使變更生效。',
  changeFailed: '電腦未能完成變更。請重試，或在電腦上打開 DSH Desktop 的「外掛」查看原因。',
  installTitle: '安裝「{name}」？', install: '安裝「{name}」',
  offTitle: '關閉「{name}」？', off: '關閉「{name}」', cancel: '保持不變',
  installBody: '「{name}」{version} 會下載到電腦上的 DSH Desktop 並開啟。', offBody: '關閉後它在電腦上的 DSH Desktop 裡停止運作，直到你重新開啟。',
  known: { cua: ['Computer Use', '讓任務查看並操作 Mac 的螢幕（僅限 macOS）。'], voice: ['語音輸入', '用說話代替打字，由電腦在本機轉寫。'], review: ['自動授權審查', '每次呼叫工具前，由模型對照你的要求檢查。'], market: ['自訂外掛索引', '從你新增的外掛索引中瀏覽和安裝外掛。'] },
  reasons: { incompatible: '這個外掛與電腦上的 DSH Desktop 版本不相容。請更新 DSH Desktop 後再試一次。', platform: '這個外掛不支援電腦的作業系統。', required: 'DSH Desktop 管理外掛時需要它，所以它不能關閉。', inUse: '電腦上還有其他設定在使用這個外掛。請先在 DSH Desktop 裡停用它們。', running: '這個外掛仍在執行。請在電腦上重新啟動 DSH Desktop 後再試一次。', gone: '電腦上的 DSH Desktop 已不再列出這個外掛。請重新打開本頁重新整理。', offline: '手機連不上電腦。請確認電腦沒有休眠、DSH Desktop 已打開，然後再試一次。' },
}
const ES: Words = {
  title: 'Complementos', row: 'Complementos del ordenador',
  hint: 'Activa o desactiva los complementos de DSH Desktop en tu ordenador; el cambio se aplica allí al momento.',
  extensions: 'Extensiones', more: 'Más complementos',
  empty: 'DSH Desktop en tu ordenador no muestra complementos.',
  notInstalled: 'No instalado (versión disponible: {version})', managed: 'Se gestiona fuera de DSH Desktop',
  working: 'Cambiando en tu ordenador…', restart: 'Hecho. Reinicia DSH Desktop en tu ordenador para terminar.',
  changeFailed: 'Tu ordenador no pudo hacer el cambio. Vuelve a intentarlo o abre Complementos en DSH Desktop para ver el motivo.',
  installTitle: '¿Instalar {name}?', install: 'Instalar {name}',
  offTitle: '¿Desactivar {name}?', off: 'Desactivar {name}', cancel: 'Dejarlo como está',
  installBody: '{name} {version} se descarga en DSH Desktop en tu ordenador y se activa.', offBody: 'Deja de funcionar en DSH Desktop en tu ordenador hasta que lo vuelvas a activar.',
  known: { cua: ['Uso de la computadora', 'Permite a las tareas ver y usar la pantalla del Mac (solo macOS).'], voice: ['Entrada de voz', 'Habla en lugar de escribir; tu ordenador lo transcribe localmente.'], review: ['Revisión de autorización automática', 'Antes de cada llamada a una herramienta, un modelo la revisa según lo que pediste.'], market: ['Índices de complementos personalizados', 'Explora e instala complementos de los índices que añadas.'] },
  reasons: { incompatible: 'Este complemento no funciona con la versión de DSH Desktop de tu ordenador. Actualiza DSH Desktop y vuelve a intentarlo.', platform: 'Este complemento no funciona en el sistema operativo de tu ordenador.', required: 'DSH Desktop necesita este complemento para gestionar complementos, así que sigue activado.', inUse: 'Otros ajustes de tu ordenador todavía usan este complemento. Desactívalos primero en DSH Desktop.', running: 'Este complemento sigue en marcha. Reinicia DSH Desktop en tu ordenador y vuelve a intentarlo.', gone: 'DSH Desktop en tu ordenador ya no muestra este complemento. Vuelve a abrir esta página para actualizarla.', offline: 'El teléfono no pudo llegar a tu ordenador. Comprueba que está activo y que DSH Desktop está abierto, y vuelve a intentarlo.' },
}
const FR: Words = {
  title: 'Modules', row: 'Modules de l’ordinateur',
  hint: 'Activez ou désactivez les modules de DSH Desktop sur votre ordinateur\u00a0; la modification s’y applique aussitôt.',
  extensions: 'Extensions', more: 'Autres modules',
  empty: 'DSH Desktop sur votre ordinateur n’affiche aucun module.',
  notInstalled: 'Non installé (version disponible\u00a0: {version})', managed: 'Géré en dehors de DSH Desktop',
  working: 'Modification sur votre ordinateur…', restart: 'C’est fait. Redémarrez DSH Desktop sur votre ordinateur pour terminer.',
  changeFailed: 'Votre ordinateur n’a pas pu faire la modification. Réessayez, ou ouvrez Modules dans DSH Desktop pour voir pourquoi.',
  installTitle: 'Installer {name}\u00a0?', install: 'Installer {name}',
  offTitle: 'Désactiver {name}\u00a0?', off: 'Désactiver {name}', cancel: 'Ne rien changer',
  installBody: '{name} {version} se télécharge dans DSH Desktop sur votre ordinateur et s’active.', offBody: 'Il cesse de fonctionner dans DSH Desktop sur votre ordinateur jusqu’à ce que vous le réactiviez.',
  known: { cua: ['Utilisation de l’ordinateur', 'Permet aux tâches de voir et d’utiliser l’écran du Mac (macOS uniquement).'], voice: ['Saisie vocale', 'Parlez au lieu de taper\u00a0; votre ordinateur transcrit localement.'], review: ['Examen des autorisations automatiques', 'Avant chaque appel d’outil, un modèle le vérifie par rapport à votre demande.'], market: ['Index de plugins personnalisés', 'Parcourez et installez des plugins depuis les index que vous ajoutez.'] },
  reasons: { incompatible: 'Ce module ne fonctionne pas avec la version de DSH Desktop de votre ordinateur. Mettez DSH Desktop à jour, puis réessayez.', platform: 'Ce module ne fonctionne pas sur le système d’exploitation de votre ordinateur.', required: 'DSH Desktop a besoin de ce module pour gérer les modules\u00a0; il reste activé.', inUse: 'D’autres réglages de votre ordinateur utilisent encore ce module. Désactivez-les d’abord dans DSH Desktop.', running: 'Ce module est encore en marche. Redémarrez DSH Desktop sur votre ordinateur, puis réessayez.', gone: 'DSH Desktop sur votre ordinateur n’affiche plus ce module. Rouvrez cette page pour l’actualiser.', offline: 'Le téléphone n’a pas pu joindre votre ordinateur. Vérifiez qu’il est allumé et que DSH Desktop est ouvert, puis réessayez.' },
}
const KO: Words = {
  title: '플러그인', row: '컴퓨터의 플러그인',
  hint: '컴퓨터의 DSH Desktop 플러그인을 여기서 켜고 끕니다. 바꾸면 컴퓨터에 바로 적용됩니다.',
  extensions: '확장 기능', more: '기타 플러그인',
  empty: '컴퓨터의 DSH Desktop에 표시된 플러그인이 없습니다.',
  notInstalled: '설치 안 됨 (설치 가능 버전: {version})', managed: 'DSH Desktop 밖에서 관리됨',
  working: '컴퓨터에서 바꾸는 중…', restart: '완료했습니다. 마무리하려면 컴퓨터에서 DSH Desktop을 다시 시작하세요.',
  changeFailed: '컴퓨터에서 변경하지 못했습니다. 다시 시도하거나 DSH Desktop의 플러그인에서 이유를 확인하세요.',
  installTitle: '{name}을(를) 설치할까요?', install: '{name} 설치',
  offTitle: '{name}을(를) 끌까요?', off: '{name} 끄기', cancel: '그대로 두기',
  installBody: '{name} {version}이(가) 컴퓨터의 DSH Desktop에 다운로드되고 켜집니다.', offBody: '다시 켤 때까지 컴퓨터의 DSH Desktop에서 작동하지 않습니다.',
  known: { cua: ['컴퓨터 사용', '작업이 Mac 화면을 보고 조작할 수 있게 합니다(macOS 전용).'], voice: ['음성 입력', '타이핑 대신 말하면 컴퓨터가 로컬에서 받아씁니다.'], review: ['자동 권한 검토', '도구를 호출하기 전에 모델이 요청 내용과 대조해 확인합니다.'], market: ['사용자 지정 플러그인 인덱스', '추가한 인덱스에서 플러그인을 찾아보고 설치합니다.'] },
  reasons: { incompatible: '이 플러그인은 컴퓨터의 DSH Desktop 버전과 호환되지 않습니다. DSH Desktop을 업데이트한 뒤 다시 시도하세요.', platform: '이 플러그인은 컴퓨터의 운영 체제에서 실행되지 않습니다.', required: 'DSH Desktop이 플러그인을 관리하는 데 필요하므로 끌 수 없습니다.', inUse: '컴퓨터의 다른 설정이 아직 이 플러그인을 사용합니다. 먼저 DSH Desktop에서 해당 설정을 끄세요.', running: '이 플러그인이 아직 실행 중입니다. 컴퓨터에서 DSH Desktop을 다시 시작한 뒤 다시 시도하세요.', gone: '컴퓨터의 DSH Desktop에 이 플러그인이 더 이상 없습니다. 이 페이지를 다시 열어 새로 고치세요.', offline: '휴대폰이 컴퓨터에 연결하지 못했습니다. 컴퓨터가 깨어 있고 DSH Desktop이 열려 있는지 확인한 뒤 다시 시도하세요.' },
}
const JA: Words = {
  title: 'プラグイン', row: 'コンピュータのプラグイン',
  hint: 'コンピュータの DSH Desktop のプラグインをここでオン・オフでき、変更はすぐにコンピュータに反映されます。',
  extensions: '拡張機能', more: 'その他のプラグイン',
  empty: 'コンピュータの DSH Desktop にプラグインがありません。',
  notInstalled: '未インストール（インストール可能なバージョン：{version}）', managed: 'DSH Desktop の外で管理',
  working: 'コンピュータで変更しています…', restart: '完了しました。コンピュータで DSH Desktop を再起動すると反映されます。',
  changeFailed: 'コンピュータで変更できませんでした。もう一度試すか、DSH Desktop のプラグインで理由を確認してください。',
  installTitle: '{name} をインストールしますか？', install: '{name} をインストール',
  offTitle: '{name} をオフにしますか？', off: '{name} をオフにする', cancel: 'このままにする',
  installBody: '{name} {version} をコンピュータの DSH Desktop にダウンロードしてオンにします。', offBody: 'もう一度オンにするまで、コンピュータの DSH Desktop で動作しなくなります。',
  known: { cua: ['Computer Use', 'タスクが Mac の画面を見て操作できるようにします（macOS のみ）。'], voice: ['音声入力', '入力の代わりに話すと、コンピュータがローカルで文字に起こします。'], review: ['自動認可レビュー', 'ツールを呼び出す前に、モデルが依頼内容と照らし合わせて確認します。'], market: ['カスタムプラグインインデックス', '追加したインデックスからプラグインを探してインストールします。'] },
  reasons: { incompatible: 'このプラグインはコンピュータの DSH Desktop のバージョンでは動きません。DSH Desktop を更新してから、もう一度試してください。', platform: 'このプラグインはコンピュータの OS では動きません。', required: 'DSH Desktop がプラグインの管理に使うため、オフにできません。', inUse: 'コンピュータの他の設定がまだこのプラグインを使っています。先に DSH Desktop でそれらをオフにしてください。', running: 'このプラグインはまだ動いています。コンピュータで DSH Desktop を再起動してから、もう一度試してください。', gone: 'コンピュータの DSH Desktop にこのプラグインはもうありません。このページを開き直して更新してください。', offline: 'スマートフォンからコンピュータにつながりませんでした。スリープしておらず DSH Desktop が開いていることを確かめて、もう一度試してください。' },
}
const RU: Words = {
  title: 'Плагины', row: 'Плагины компьютера',
  hint: 'Включайте и выключайте плагины DSH Desktop на компьютере — изменение сразу применяется там.',
  extensions: 'Расширения', more: 'Другие плагины',
  empty: 'DSH Desktop на компьютере не показывает плагинов.',
  notInstalled: 'Не установлен (доступная версия: {version})', managed: 'Управляется вне DSH Desktop',
  working: 'Меняем на компьютере…', restart: 'Готово. Перезапустите DSH Desktop на компьютере, чтобы закончить.',
  changeFailed: 'Компьютеру не удалось внести изменение. Попробуйте ещё раз или откройте «Плагины» в DSH Desktop, чтобы узнать причину.',
  installTitle: 'Установить «{name}»?', install: 'Установить «{name}»',
  offTitle: 'Выключить «{name}»?', off: 'Выключить «{name}»', cancel: 'Оставить как есть',
  installBody: '«{name}» {version} загрузится в DSH Desktop на компьютере и включится.', offBody: 'Он перестанет работать в DSH Desktop на компьютере, пока вы снова его не включите.',
  known: { cua: ['Использование компьютера', 'Позволяет задачам видеть экран Mac и управлять им (только macOS).'], voice: ['Голосовой ввод', 'Говорите вместо набора — компьютер расшифрует речь локально.'], review: ['Проверка автоматической авторизации', 'Модель сверяет каждый вызов инструмента с вашей просьбой перед запуском.'], market: ['Пользовательские индексы плагинов', 'Просматривайте и устанавливайте плагины из добавленных индексов.'] },
  reasons: { incompatible: 'Этот плагин не работает с версией DSH Desktop на компьютере. Обновите DSH Desktop и попробуйте снова.', platform: 'Этот плагин не работает в операционной системе компьютера.', required: 'DSH Desktop нужен этот плагин для управления плагинами, поэтому его нельзя выключить.', inUse: 'Другие настройки на компьютере ещё используют этот плагин. Сначала выключите их в DSH Desktop.', running: 'Этот плагин ещё работает. Перезапустите DSH Desktop на компьютере и попробуйте снова.', gone: 'DSH Desktop на компьютере больше не показывает этот плагин. Откройте эту страницу заново, чтобы обновить её.', offline: 'Телефону не удалось связаться с компьютером. Проверьте, что он не спит и DSH Desktop открыт, и попробуйте снова.' },
}
const translations: Record<string, Words> = { zh: ZH, 'zh-Hant': ZH_HANT, es: ES, fr: FR, ko: KO, ja: JA, ru: RU }
const key = (locale: string) => { const l = locale.replace(/_/g, '-').toLowerCase(); return l.startsWith('zh') ? /hant|tw|hk|mo/.test(l) ? 'zh-Hant' : 'zh' : l.split('-')[0]! }
export function pluginStrings(locale: string): Words { return translations[key(locale)] ?? EN }
export const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m)
/** Why the computer refused a change, from DSH's reason code, in words that say what to do next (DSH Desktop's own reasons,
 * @deepseek-ai/dsh-client-ui-plugin-manager lib/client.js, said for the phone). Unknown codes read the general line. */
const CODES: Record<string, keyof Words['reasons']> = {
  'incompatible-version': 'incompatible', 'unsupported-platform': 'platform', 'management-required': 'required', 'bundle-in-use': 'inUse',
  'stop-profile': 'running', 'not-bundle': 'gone', 'unknown-plugin': 'gone', network: 'offline', timeout: 'offline',
}
export const reasonOf = (w: Words, code: string): string | undefined => { const k = CODES[code]; return k ? w.reasons[k] : undefined }
