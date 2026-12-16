import { locale } from 'nsh'
import { dodoTools } from './dodo.ts'
import { language, S } from './strings.ts'

const words = (add: string, unsupported: string, readOnly: string, from: string, untitled: string) => ({ add, unsupported, readOnly, from, untitled })
const languages = {
  en: words('New Dodo conversation', 'For Dodo, update DSH Desktop on your computer.', 'This phone may only read. Turn on Allow changes for this phone in DSH Desktop › Settings › DSH Anywhere.', 'From Dodo', 'Untitled session'),
  zh: words('新建 Dodo 对话', '要使用 Dodo，请更新电脑上的 DSH Desktop。', '此手机只能查看。请在 DSH Desktop › 设置 › DSH Anywhere 中为此手机开启「允许更改」。', '来自 Dodo', '无标题会话'),
  'zh-Hant': words('新增 Dodo 對話', '若要使用 Dodo，請更新電腦上的 DSH Desktop。', '此手機只能檢視。請在 DSH Desktop › 設定 › DSH Anywhere 中為此手機開啟「允許變更」。', '來自 Dodo', '無標題對話'),
  es: words('Nueva conversación con Dodo', 'Para usar Dodo, actualiza DSH Desktop en tu ordenador.', 'Este teléfono solo puede leer. Activa Permitir cambios para este teléfono en DSH Desktop › Ajustes › DSH Anywhere.', 'De Dodo', 'Sesión sin título'),
  fr: words('Nouvelle conversation Dodo', 'Pour utiliser Dodo, mettez à jour DSH Desktop sur votre ordinateur.', 'Ce téléphone est en lecture seule. Activez « Autoriser les modifications » pour ce téléphone dans DSH Desktop › Réglages › DSH Anywhere.', 'De Dodo', 'Session sans titre'),
  ko: words('새 Dodo 대화', 'Dodo를 사용하려면 컴퓨터에서 DSH Desktop을 업데이트하세요.', '이 휴대폰은 읽기 전용입니다. DSH Desktop › 설정 › DSH Anywhere에서 이 휴대폰의 변경 허용을 켜세요.', 'Dodo에서 보냄', '제목 없는 세션'),
  ja: words('新しい Dodo の会話', 'Dodo を使うには、コンピュータの DSH Desktop を更新してください。', 'この端末は読み取り専用です。DSH Desktop › 設定 › DSH Anywhere で、この端末の「変更を許可」をオンにしてください。', 'Dodo から', '無題のセッション'),
  ru: words('Новый чат с Dodo', 'Для Dodo обновите DSH Desktop на компьютере.', 'На этом телефоне доступно только чтение. В DSH Desktop › Настройки › DSH Anywhere включите «Разрешить изменения» для этого телефона.', 'От Dodo', 'Сеанс без названия'),
}
const coordinator = ([headerIdle, headerWaiting, headerDispatching]: [string, string, string], message: string, offline: string, waiting: string, dispatching: string, watching: string, intro: string, archivedRestore: string, restore: string, empty: string, watchingOne = watching) => ({ headerIdle, headerWaiting, headerDispatching, message, offline, waiting, dispatching, watching, watchingOne, intro, archivedRestore, restore, empty })
const coordinatorCopy = {
  en: coordinator(['Nothing running', '{w} waiting for you', 'Dispatching'], 'Ask Dodo to start or check work', 'Desktop not connected', '{w} waiting for you, {n} watched', 'Dispatching, {n} watched', 'Watching {n} sessions', 'Not watching any sessions', 'Archived. Tap to restore', 'Restore', 'Dodo starts sessions in your projects, watches them and tells you when one needs you.', 'Watching {n} session'),
  zh: coordinator(['没有在跑的会话', '{w} 个等你', '正在派活'], '让 Dodo 开工或查看进度', 'Desktop 未连接', '{w} 个等你，跟进 {n} 个', '正在派活，正看 {n} 个会话', '正在看 {n} 个会话', '没有在看的会话', '已归档，轻点恢复', '恢复', 'Dodo 在你的项目中启动会话、跟进进度，需要你时会告诉你。'),
  'zh-Hant': coordinator(['沒有進行中的對話', '{w} 個等你', '分派中'], '讓 Dodo 開工或查看進度', 'Desktop 未連線', '{w} 個等你，追蹤 {n} 個', '分派中，追蹤 {n} 個對話', '正在追蹤 {n} 個對話', '目前沒有追蹤的對話', '已封存，點一下還原', '還原', 'Dodo 在你的專案中開啟對話、追蹤進度，需要你時會通知你。'),
  es: coordinator(['Nada en curso', '{w} esperan', 'Asignando'], 'Pide a Dodo que inicie o revise tareas', 'Desktop sin conexión', '{w} esperan, {n} en seguimiento', 'Asignando, {n} en seguimiento', 'Siguiendo {n} sesiones', 'Ninguna sesión en seguimiento', 'Archivada. Toca para restaurar', 'Restaurar', 'Dodo inicia sesiones en tus proyectos, las supervisa y te avisa cuando alguna te necesita.', 'Siguiendo {n} sesión'),
  fr: coordinator(['Rien en cours', '{w} en attente', 'Répartition'], 'Demandez à Dodo de lancer ou de vérifier une tâche', 'Desktop non connecté', '{w} en attente, {n} suivies', 'Répartition, {n} suivies', 'Suivi de {n} sessions', 'Aucune session suivie', 'Touchez pour désarchiver', 'Restaurer', 'Dodo lance des sessions dans vos projets, les suit et vous prévient si l’une d’elles a besoin de vous.', 'Suivi de {n} session'),
  ko: coordinator(['진행 중 없음', '{w}개 응답 대기', '작업 배정 중'], 'Dodo에게 작업 시작이나 진행 확인 요청', 'Desktop 연결 안 됨', '{w}개 응답 대기, 세션 {n}개 확인 중', '작업 배정 중, 세션 {n}개 확인 중', '세션 {n}개 확인 중', '확인 중인 세션 없음', '보관됨. 눌러서 복원', '복원', 'Dodo가 프로젝트에서 세션을 시작하고 진행 상황을 살피며 응답이 필요하면 알려 줍니다.'),
  ja: coordinator(['実行中なし', '返答待ち{w}件', '割り当て中'], 'Dodo に作業の開始や進捗の確認を依頼', 'Desktop 未接続', '返答待ち{w}件、確認中{n}件', '割り当て中、{n}件を確認中', '{n}件のセッションを確認中', '確認中のセッションなし', 'アーカイブ済み。タップで復元', '復元', 'Dodo はプロジェクトでセッションを開始し、進捗を見守り、対応が必要なときに知らせます。'),
  ru: coordinator(['Ничего не идёт', 'Ждут: {w}', 'Раздаёт задачи'], 'Попросите Dodo начать или проверить работу', 'Desktop не подключён', 'Ждут: {w}, на контроле: {n}', 'Раздаёт задачи, следит за {n}', 'Сеансов под наблюдением: {n}', 'Нет отслеживаемых сеансов', 'В архиве. Нажмите для возврата', 'Восстановить', 'Dodo запускает сеансы в ваших проектах, следит за ними и сообщает, когда нужен ваш ответ.'),
} satisfies Record<keyof typeof languages, ReturnType<typeof coordinator>>
const extra = {
  en: ['Reports', 'Needs every project', 'Update DSH Anywhere', 'Ask the owner to turn on Allow changes for this phone in DSH Desktop › Settings › DSH Anywhere.'],
  zh: ['汇报', '需要访问所有项目', '更新 DSH Anywhere', '请让所有者在 DSH Desktop › 设置 › DSH Anywhere 中为此手机开启「允许更改」。'],
  'zh-Hant': ['回報', '需要存取所有專案', '更新 DSH Anywhere', '請擁有者在 DSH Desktop › 設定 › DSH Anywhere 中為此手機開啟「允許變更」。'],
  es: ['Informes', 'Necesita todos los proyectos', 'Actualizar DSH Anywhere', 'Pide al propietario que active Permitir cambios para este teléfono en DSH Desktop › Ajustes › DSH Anywhere.'],
  fr: ['Rapports', 'Accès à tous les projets requis', 'Mettre à jour DSH Anywhere', 'Demandez au propriétaire d’activer « Autoriser les modifications » pour ce téléphone dans DSH Desktop › Réglages › DSH Anywhere.'],
  ko: ['보고', '모든 프로젝트 접근 필요', 'DSH Anywhere 업데이트', '소유자에게 DSH Desktop › 설정 › DSH Anywhere에서 이 휴대폰의 변경 허용을 켜 달라고 요청하세요.'],
  ja: ['報告', 'すべてのプロジェクトへのアクセスが必要', 'DSH Anywhere を更新', '所有者に DSH Desktop › 設定 › DSH Anywhere でこの端末の「変更を許可」をオンにするよう依頼してください。'],
  ru: ['Отчёты', 'Нужен доступ ко всем проектам', 'Обновите DSH Anywhere', 'Попросите владельца включить «Разрешить изменения» для этого телефона в DSH Desktop › Настройки › DSH Anywhere.'],
} satisfies Record<keyof typeof languages, [string, string, string, string]>
const settingCopy = {
  en: ['Dodo starts and watches sessions in your projects. Turning it off keeps its chats and memory.', 'Only a phone that may change this computer can turn Dodo on or off.', 'Update DSH Anywhere on the computer to turn Dodo on or off.', "Couldn’t change it. Try again.", "Couldn't read this setting from the computer."],
  zh: ['Dodo 在你的项目里开会话并跟进。关闭后对话和记忆都会保留。', '只有获准更改此电脑的手机才能开关 Dodo。', '请更新电脑上的 DSH Anywhere，以便开关 Dodo。', '未能更改，请重试。', '未能从电脑读取此设置。'],
  'zh-Hant': ['Dodo 在你的專案裡開對話並追蹤。關閉後對話和記憶都會保留。', '只有獲准變更這部電腦的手機才能開關 Dodo。', '請更新電腦上的 DSH Anywhere，以便開關 Dodo。', '無法變更，請再試一次。', '無法從電腦讀取此設定。'],
  es: ['Dodo inicia y sigue sesiones en tus proyectos. Al desactivarlo, conserva sus chats y su memoria.', 'Solo un teléfono con permiso para modificar este ordenador puede activar o desactivar Dodo.', 'Actualiza DSH Anywhere en el ordenador para activar o desactivar Dodo.', 'No se pudo cambiar. Inténtalo de nuevo.', 'No se pudo leer este ajuste del ordenador.'],
  fr: ['Dodo lance et suit des sessions dans vos projets. Désactivé, il garde ses conversations et sa mémoire.', 'Seul un téléphone autorisé à modifier cet ordinateur peut activer ou désactiver Dodo.', 'Mettez à jour DSH Anywhere sur l’ordinateur pour activer ou désactiver Dodo.', 'Modification impossible. Réessayez.', 'Impossible de lire ce réglage sur l’ordinateur.'],
  ko: ['Dodo가 프로젝트에서 세션을 시작하고 지켜봅니다. 꺼도 대화와 기억은 유지됩니다.', '이 컴퓨터를 변경할 권한이 있는 휴대폰에서만 Dodo를 켜거나 끌 수 있습니다.', 'Dodo를 켜거나 끄려면 컴퓨터에서 DSH Anywhere를 업데이트하세요.', '변경하지 못했습니다. 다시 시도하세요.', '컴퓨터에서 이 설정을 읽지 못했습니다.'],
  ja: ['Dodo はプロジェクトでセッションを開始し、見守ります。オフにしても会話と記憶は残ります。', 'Dodo のオン・オフを切り替えられるのは、このコンピュータを変更できる端末だけです。', 'Dodo をオンまたはオフにするには、コンピュータの DSH Anywhere を更新してください。', '変更できませんでした。もう一度お試しください。', 'コンピュータからこの設定を読み取れませんでした。'],
  ru: ['Dodo запускает сеансы в проектах и следит за ними. При отключении чаты и память сохраняются.', 'Включать и выключать Dodo можно только с телефона, которому разрешено вносить изменения на этом компьютере.', 'Чтобы включать и выключать Dodo, обновите DSH Anywhere на компьютере.', 'Не удалось изменить настройку. Попробуйте снова.', 'Не удалось получить эту настройку с компьютера.'],
} satisfies Record<keyof typeof languages, [string, string, string, string, string]>
const eventWords = {
  en: ['Turn ended', 'Report received', 'Request opened', 'Request closed', 'Update'],
  zh: ['回合结束', '收到汇报', '收到请求', '请求已关闭', '更新'], 'zh-Hant': ['回合結束', '收到回報', '收到請求', '請求已關閉', '更新'],
  es: ['Turno finalizado', 'Informe recibido', 'Solicitud abierta', 'Solicitud cerrada', 'Actualización'], fr: ['Tour terminé', 'Rapport reçu', 'Demande ouverte', 'Demande close', 'Mise à jour'],
  ko: ['턴 종료', '보고 수신', '요청 접수', '요청 종료', '업데이트'], ja: ['ターン終了', '報告を受信', 'リクエストを受信', 'リクエスト終了', '更新'],
  ru: ['Ход завершён', 'Получен отчёт', 'Запрос открыт', 'Запрос закрыт', 'Обновление'],
} satisfies Record<keyof typeof languages, [string, string, string, string, string]>
const switcher = {
  en: ['Dodo conversations', 'Switch Dodo conversation', 'Conversation created. Tap the title to choose it.'],
  zh: ['Dodo 对话', '切换 Dodo 对话', '对话已创建。点按顶部标题即可选择新对话。'],
  'zh-Hant': ['Dodo 對話', '切換 Dodo 對話', '對話已建立。點選頂端標題即可選擇新對話。'],
  es: ['Conversaciones con Dodo', 'Cambiar de conversación con Dodo', 'Se ha creado la conversación. Toca el título para seleccionarla.'],
  fr: ['Conversations Dodo', 'Changer de conversation Dodo', 'La conversation a été créée. Touchez le titre pour la sélectionner.'],
  ko: ['Dodo 대화', 'Dodo 대화 전환', '대화를 만들었습니다. 제목을 눌러 새 대화를 선택하세요.'],
  ja: ['Dodo の会話', 'Dodo の会話を切り替える', '会話を作成しました。タイトルをタップして新しい会話を選んでください。'],
  ru: ['Чаты с Dodo', 'Сменить чат с Dodo', 'Чат создан. Нажмите на заголовок, чтобы выбрать новый чат.'],
} satisfies Record<keyof typeof languages, [string, string, string]>
const introduction = (about: string, description: string, examples: [string, string, string], approval: string, memory: string, memoryReadOnly: string, settings: string, dismiss: string) => ({ about, description, examples, approval, memory, memoryReadOnly, settings, dismiss })
const introCopy = {
  en: introduction('About Dodo', 'Talk only to Dodo. It starts sessions in your projects, watches them and tells you when one needs you.', ['Fix the login redirect in sample-app', 'Which sessions are waiting for me?', 'From now on, run the tests before reporting back'], 'Only you can approve. Dodo never approves for you.', 'Ask Dodo to remember a rule, or edit it yourself in {notes}.', 'Ask Dodo to remember a rule.', 'You can turn Dodo off in Settings.', 'Got it'),
  zh: introduction('介绍 Dodo', '只要跟 Dodo 说就行。它会在你的项目里启动会话、跟进进度，需要你时会提醒你。', ['修复 sample-app 的登录跳转', '哪些会话在等我？', '以后先跑测试，再汇报结果'], '只有你能批准请求，Dodo 不会替你批准。', '可以让 Dodo 记住规则，也可以在 {notes} 里自己改。', '可以让 Dodo 记住规则。', '你可以在设置里关闭 Dodo。', '知道了'),
  'zh-Hant': introduction('介紹 Dodo', '只要跟 Dodo 說就好。它會在你的專案裡開啟對話、追蹤進度，需要你時會通知你。', ['修正 sample-app 的登入重新導向', '哪些對話在等我？', '以後先跑測試，再回報結果'], '只有你能核准請求，Dodo 不會代你核准。', '可以請 Dodo 記住規則，也可以在 {notes} 裡自己改。', '可以請 Dodo 記住規則。', '你可以在設定裡關閉 Dodo。', '知道了'),
  es: introduction('Acerca de Dodo', 'Solo tienes que hablar con Dodo. Abre sesiones en tus proyectos, las sigue y te avisa cuando alguna te necesita.', ['Corrige la redirección al iniciar sesión en sample-app', '¿Qué sesiones están esperando mi respuesta?', 'A partir de ahora, ejecuta las pruebas antes de avisarme del resultado'], 'Solo tú puedes aprobar las solicitudes. Dodo nunca las aprueba por ti.', 'Pídele a Dodo que recuerde una regla o edítala en {notes}.', 'Pídele a Dodo que recuerde una regla.', 'Puedes desactivar Dodo en Ajustes.', 'Entendido'),
  fr: introduction('À propos de Dodo', 'Parlez simplement à Dodo. Il lance des sessions dans vos projets, les suit et vous prévient si l’une d’elles a besoin de vous.', ['Corrige la redirection après la connexion dans sample-app', 'Quelles sessions attendent ma réponse ?', 'Désormais, lance les tests avant de me faire ton compte rendu'], 'Vous seul pouvez approuver les demandes. Dodo ne le fait jamais à votre place.', 'Demandez à Dodo de retenir une règle ou modifiez-la vous-même dans {notes}.', 'Demandez à Dodo de retenir une règle.', 'Vous pouvez désactiver Dodo dans les réglages.', 'Compris'),
  ko: introduction('Dodo 소개', 'Dodo에게만 말하면 됩니다. 프로젝트에서 세션을 시작하고 진행 상황을 살피다가 응답이 필요하면 알려 줍니다.', ['sample-app의 로그인 리디렉션을 고쳐 줘', '어떤 세션이 내 답변을 기다리고 있어?', '앞으로는 결과를 알려 주기 전에 테스트부터 실행해 줘'], '승인은 본인만 할 수 있습니다. Dodo는 대신 승인하지 않습니다.', 'Dodo에게 규칙을 기억해 달라고 하거나 {notes}에서 직접 수정할 수 있습니다.', 'Dodo에게 규칙을 기억해 달라고 할 수 있습니다.', '설정에서 Dodo를 끌 수 있습니다.', '확인'),
  ja: introduction('Dodo について', 'Dodo に話しかけるだけで、プロジェクトのセッションを開始し、進捗を見守り、対応が必要になったら知らせてくれます。', ['sample-app のログイン後のリダイレクトを直して', 'どのセッションが私の返事を待っている？', '今後は報告する前にテストを実行して'], '承認できるのはあなただけです。Dodo が代わりに承認することはありません。', 'Dodo にルールを覚えてもらうことも、{notes} で自分で編集することもできます。', 'Dodo にルールを覚えてもらえます。', '設定で Dodo をオフにできます。', 'わかった'),
  ru: introduction('О Dodo', 'Достаточно обратиться к Dodo. Он запускает сеансы в ваших проектах, следит за ними и сообщает, когда нужно ваше участие.', ['Исправь перенаправление при входе в sample-app', 'Какие сеансы ждут моего ответа?', 'С этого момента запускай тесты, прежде чем сообщать о результатах'], 'Одобрять запросы можете только вы. Dodo никогда не делает этого за вас.', 'Попросите Dodo запомнить правило или измените его сами в разделе {notes}.', 'Попросите Dodo запомнить правило.', 'Dodo можно отключить в настройках.', 'Понятно'),
} satisfies Record<keyof typeof languages, ReturnType<typeof introduction>>
const actions = {
  en: ['Started', 'Listed', 'Sent', 'Read', 'Stopped', 'Checked requests', 'Answered', 'Watching', 'Stopped watching', 'Queued', 'Saved a note', 'Listed models', 'Changed the model'],
  zh: ['已启动', '已列出', '已发送', '已读取', '已停止', '已查看请求', '已答复', '正在关注', '已取消关注', '已加入队列', '已保存笔记', '已列出模型', '已更换模型'],
  'zh-Hant': ['已啟動', '已列出', '已傳送', '已讀取', '已停止', '已查看請求', '已答覆', '正在追蹤', '已停止追蹤', '已加入佇列', '已儲存筆記', '已列出模型', '已更換模型'],
  es: ['Inició', 'Enumeró', 'Envió', 'Leyó', 'Detuvo', 'Revisó las solicitudes', 'Respondió', 'En seguimiento', 'Dejó de seguir', 'Añadió a la cola', 'Guardó una nota', 'Enumeró los modelos', 'Cambió el modelo'],
  fr: ['A démarré', 'A listé', 'A envoyé', 'A lu', 'A arrêté', 'A vérifié les demandes', 'A répondu', 'Suit la session', 'A cessé de suivre', 'A mis en file d’attente', 'A enregistré une note', 'A listé les modèles', 'A changé le modèle'],
  ko: ['시작함', '목록 확인함', '보냄', '읽음', '중지함', '요청 확인함', '응답함', '추적 중', '추적 중지함', '대기열에 추가함', '메모 저장함', '모델 목록 확인함', '모델 변경함'],
  ja: ['開始しました', '一覧を取得しました', '送信しました', '読み取りました', '停止しました', 'リクエストを確認しました', '回答しました', '追跡中', '追跡を停止しました', 'キューに追加しました', 'メモを保存しました', 'モデル一覧を取得しました', 'モデルを変更しました'],
  ru: ['Запустил', 'Получил список', 'Отправил', 'Прочитал', 'Остановил', 'Проверил запросы', 'Ответил', 'Следит', 'Перестал следить', 'Добавил в очередь', 'Сохранил заметку', 'Получил список моделей', 'Сменил модель'],
} satisfies Record<keyof typeof languages, readonly string[] & { length: typeof dodoTools extends readonly [...infer Actions, 'memory_read'] ? Actions['length'] : never }>
const deletedLabel = { en: 'Deleted', zh: '已删除', 'zh-Hant': '已刪除', es: 'Eliminada', fr: 'Supprimée', ko: '삭제됨', ja: '削除済み', ru: 'Удалён' } satisfies Record<keyof typeof languages, string>
const watchingActions = {
  en: ['Watching', 'Stop watching'], zh: ['在看', '停止看'], 'zh-Hant': ['正在追蹤', '停止追蹤'],
  es: ['En seguimiento', 'Dejar de seguir'], fr: ['Sessions suivies', 'Ne plus suivre'], ko: ['확인 중인 세션', '추적 중지'],
  ja: ['確認中', '確認をやめる'], ru: ['Под наблюдением', 'Перестать следить'],
} satisfies Record<keyof typeof languages, [string, string]>
const archivedLabel = {
  en: 'Archived',
  zh: '已归档',
  'zh-Hant': '已封存',
  es: 'Archivada',
  fr: 'Archivée',
  ko: '보관됨',
  ja: 'アーカイブ済み',
  ru: 'В архиве',
}
const noteCopy = (title: string, instructions: string, memory: string, updatedInstructions: string, updatedMemory: string,
  instructionsHelp: string, memoryHelp: string, save: string, undo: string, undoLast: string, open: string, changed: string,
  conflict: string, reload: string, keep: string, instructionsLimit: string, memoryLimit: string, instructionsUsage: string, memoryUsage: string, read: string, copyFailed: string) =>
  ({ title, instructions, memory, updatedInstructions, updatedMemory, instructionsHelp, memoryHelp, save, undo, undoLast, open, changed, conflict, reload, keep, instructionsLimit, memoryLimit, instructionsUsage, memoryUsage, read, copyFailed })
const notes = {
  en: noteCopy('Instructions and memory', 'Instructions', 'Memory', 'Updated instructions', 'Updated memory', 'Your standing rules for Dodo. Dodo reads them every turn and may tidy them, but won’t change what they mean.', 'What Dodo remembers. Dodo keeps it current and short.', 'Save', 'Undo', 'Undo last change', 'Open instructions and memory', 'Changed elsewhere', 'Dodo, the computer or another phone saved a newer version first. Your edit wasn’t saved.', 'Load latest and copy my text', 'Keep editing', 'Instructions are over their limit. Shorten them to save.', 'Memory is over its limit. Shorten it to save.', 'Instructions {used}% used', 'Memory {used}% used', 'Read a note', 'Couldn’t copy your text. Your edit is still here.'),
  zh: noteCopy('指令和记忆', '指令', '记忆', '已更新指令', '已更新记忆', '你为 Dodo 定下的长期规则。Dodo 每轮都会读取，可以整理措辞，但不会改变原意。', 'Dodo 记住的内容。Dodo 会及时更新，保持简短。', '保存', '撤销', '撤销上次修改', '打开指令和记忆', '已在别处修改', 'Dodo、电脑或另一部手机先保存了新版本。你的修改未保存。', '加载最新版并复制我的文字', '继续编辑', '指令已超出长度上限。请缩短后保存。', '记忆已超出长度上限。请缩短后保存。', '指令已用 {used}%', '记忆已用 {used}%', '已读取笔记', '无法复制文字。你的修改仍在这里。'),
  'zh-Hant': noteCopy('指令和記憶', '指令', '記憶', '已更新指令', '已更新記憶', '你為 Dodo 設定的長期規則。Dodo 每輪都會讀取，可以整理措辭，但不會改變原意。', 'Dodo 記住的內容。Dodo 會持續更新，保持簡短。', '儲存', '復原', '復原上次修改', '開啟指令和記憶', '已在別處修改', 'Dodo、電腦或另一支手機先儲存了新版本。你的修改尚未儲存。', '載入最新版並複製我的文字', '繼續編輯', '指令已超出長度上限。請縮短後儲存。', '記憶已超出長度上限。請縮短後儲存。', '指令已用 {used}%', '記憶已用 {used}%', '已讀取筆記', '無法複製文字。你的修改仍在這裡。'),
  es: noteCopy('Instrucciones y memoria', 'Instrucciones', 'Memoria', 'Actualizó las instrucciones', 'Actualizó la memoria', 'Tus reglas permanentes para Dodo. Las lee en cada turno y puede ordenarlas sin cambiar su sentido.', 'Lo que Dodo recuerda. Lo mantiene al día y breve.', 'Guardar', 'Deshacer', 'Deshacer el último cambio', 'Abrir instrucciones y memoria', 'Se modificó en otro lugar', 'Dodo, el ordenador u otro teléfono guardó antes una versión más reciente. Tu edición no se guardó.', 'Cargar la última versión y copiar mi texto', 'Seguir editando', 'Las instrucciones superan el límite. Acórtalas para guardarlas.', 'La memoria supera el límite. Acorta el texto para guardarlo.', 'Instrucciones: {used} % del límite', 'Memoria: {used} % del límite', 'Leyó una nota', 'No se pudo copiar el texto. Tu edición sigue aquí.'),
  fr: noteCopy('Instructions et mémoire', 'Instructions', 'Mémoire', 'Instructions mises à jour', 'Mémoire mise à jour', 'Vos règles permanentes pour Dodo. Dodo les lit à chaque tour et peut les reformuler sans changer leur sens.', 'Ce que Dodo retient. Dodo garde ces notes à jour et concises.', 'Enregistrer', 'Annuler', 'Annuler la dernière modification', 'Ouvrir les instructions et la mémoire', 'Modifié ailleurs', 'Dodo, l’ordinateur ou un autre téléphone a enregistré une version plus récente. Votre modification n’a pas été enregistrée.', 'Charger la dernière version et copier mon texte', 'Continuer à modifier', 'Les instructions dépassent la limite. Raccourcissez-les pour les enregistrer.', 'La mémoire dépasse la limite. Raccourcissez le texte pour l’enregistrer.', 'Instructions : {used} % de la limite', 'Mémoire : {used} % de la limite', 'A lu une note', 'Impossible de copier le texte. Votre modification est toujours là.'),
  ko: noteCopy('지침과 기억', '지침', '기억', '지침을 업데이트함', '기억을 업데이트함', 'Dodo가 항상 따르는 규칙입니다. 매 차례 읽으며, 뜻을 바꾸지 않고 문구를 다듬을 수 있습니다.', 'Dodo가 기억하는 내용입니다. 최신 상태로 간결하게 유지합니다.', '저장', '되돌리기', '마지막 변경 되돌리기', '지침과 기억 열기', '다른 곳에서 변경됨', 'Dodo, 컴퓨터 또는 다른 휴대폰이 새 버전을 먼저 저장했습니다. 내 수정은 저장되지 않았습니다.', '최신 버전 불러오고 내 텍스트 복사', '계속 편집', '지침이 한도를 초과했습니다. 내용을 줄여서 저장하세요.', '기억이 한도를 초과했습니다. 내용을 줄여서 저장하세요.', '지침 {used}% 사용', '기억 {used}% 사용', '메모를 읽음', '텍스트를 복사하지 못했습니다. 수정 내용은 그대로 있습니다.'),
  ja: noteCopy('指示と記憶', '指示', '記憶', '指示を更新しました', '記憶を更新しました', 'Dodo がいつも従うルールです。毎ターン読み取り、意味を変えずに表現を整えることがあります。', 'Dodo が覚えている内容です。最新の状態で簡潔に保ちます。', '保存', '元に戻す', '最後の変更を元に戻す', '指示と記憶を開く', '別の場所で変更されました', 'Dodo、コンピュータ、または別の端末が先に新しい版を保存しました。編集内容は保存されていません。', '最新版を読み込んで自分のテキストをコピー', '編集を続ける', '指示が上限を超えています。短くしてから保存してください。', '記憶が上限を超えています。短くしてから保存してください。', '指示：{used}% 使用', '記憶：{used}% 使用', 'メモを読み取りました', 'テキストをコピーできませんでした。編集内容は残っています。'),
  ru: noteCopy('Инструкции и память', 'Инструкции', 'Память', 'Инструкции обновлены', 'Память обновлена', 'Ваши постоянные правила для Dodo. Он читает их на каждом ходу и может поправить формулировки, не меняя смысла.', 'То, что помнит Dodo. Он держит записи актуальными и краткими.', 'Сохранить', 'Отменить', 'Отменить последнее изменение', 'Открыть инструкции и память', 'Изменено в другом месте', 'Dodo, компьютер или другой телефон уже сохранили новую версию. Ваши правки не сохранены.', 'Загрузить новую версию и скопировать мой текст', 'Продолжить редактирование', 'Инструкции превышают лимит. Сократите их, чтобы сохранить.', 'Память превышает лимит. Сократите текст, чтобы сохранить.', 'Инструкции: {used}% лимита', 'Память: {used}% лимита', 'Прочитал заметку', 'Не удалось скопировать текст. Ваши правки остались здесь.'),
} satisfies Record<keyof typeof languages, ReturnType<typeof noteCopy>>
const discardNotes = {
  en: ['Discard unsaved changes?', 'Discard changes'], zh: ['放弃未保存的修改？', '放弃修改'], 'zh-Hant': ['放棄未儲存的修改？', '放棄修改'],
  es: ['¿Descartar los cambios sin guardar?', 'Descartar cambios'], fr: ['Abandonner les modifications non enregistrées ?', 'Abandonner les modifications'],
  ko: ['저장하지 않은 변경을 버릴까요?', '변경 버리기'], ja: ['保存していない変更を破棄しますか？', '変更を破棄'], ru: ['Отменить несохранённые правки?', 'Отменить правки'],
} satisfies Record<keyof typeof languages, [string, string]>
const noteEvents = {
  en: ['Change undone. Dodo will use the current file.', 'File changed. Dodo will use the current file.'],
  zh: ['已撤销这次改动。Dodo 会以当前文件为准。', '文件已更改。Dodo 会以当前文件为准。'],
  'zh-Hant': ['已復原這次修改。Dodo 會以目前檔案為準。', '檔案已變更。Dodo 會以目前檔案為準。'],
  es: ['Cambio deshecho. Dodo usará el archivo actual.', 'Archivo modificado. Dodo usará el archivo actual.'],
  fr: ['Modification annulée. Dodo utilisera le fichier actuel.', 'Fichier modifié. Dodo utilisera le fichier actuel.'],
  ko: ['변경을 되돌렸습니다. Dodo는 현재 파일을 사용합니다.', '파일이 변경되었습니다. Dodo는 현재 파일을 사용합니다.'],
  ja: ['変更を元に戻しました。Dodo は現在のファイルを使います。', 'ファイルが変更されました。Dodo は現在のファイルを使います。'],
  ru: ['Изменение отменено. Dodo будет использовать текущий файл.', 'Файл изменён. Dodo будет использовать текущий файл.'],
} satisfies Record<keyof typeof languages, [string, string]>
const noticeCopy = {
  en: ['Instructions and memory: {n} changes', '{file} changed', '{file} change undone', 'You, in the editor', 'Another program on the computer', 'Source not recorded', 'Time not recorded', 'File not recorded'],
  zh: ['指令和记忆被修改了 {n} 次', '{file} 已修改', '已撤销 {file} 的修改', '你在编辑页修改', '电脑上其他程序修改', '未记录修改来源', '未记录时间', '未记录文件'],
  'zh-Hant': ['指令和記憶已修改 {n} 次', '{file} 已修改', '已復原 {file} 的修改', '你在編輯頁修改', '電腦上其他程式修改', '未記錄修改來源', '未記錄時間', '未記錄檔案'],
  es: ['Instrucciones y memoria: {n} cambios', '{file} modificado', 'Cambio en {file} deshecho', 'Tú, en el editor', 'Otro programa del ordenador', 'Origen no registrado', 'Hora no registrada', 'Archivo no registrado'],
  fr: ['Instructions et mémoire : {n} modifications', '{file} modifié', 'Modification de {file} annulée', 'Vous, dans l’éditeur', 'Un autre programme sur l’ordinateur', 'Source non enregistrée', 'Heure non enregistrée', 'Fichier non enregistré'],
  ko: ['지침과 기억 변경: {n}회', '{file} 변경됨', '{file} 변경 되돌림', '편집기에서 직접 수정', '컴퓨터의 다른 프로그램이 수정', '변경 출처 기록 없음', '시간 기록 없음', '파일 기록 없음'],
  ja: ['指示と記憶の変更：{n}回', '{file} を変更', '{file} の変更を元に戻しました', 'あなたが編集画面で変更', 'コンピュータの別のプログラムが変更', '変更元の記録なし', '時刻の記録なし', 'ファイルの記録なし'],
  ru: ['Изменений инструкций и памяти: {n}', '{file} изменён', 'Изменение {file} отменено', 'Вы, в редакторе', 'Другая программа на компьютере', 'Источник не записан', 'Время не записано', 'Файл не записан'],
} satisfies Record<keyof typeof languages, [string, string, string, string, string, string, string, string]>
export const dodoWords = () => {
  const tag = (language() === 'system' ? locale() : language()).toLowerCase(), lang = tag.split('-')[0]!
  const key = (lang === 'zh' && /-(hant|tw|hk|mo)(-|$)/.test(tag) ? 'zh-Hant' : lang) as keyof typeof languages
  const [reports, scope, updateCompanion, forbidden] = extra[key] ?? extra.en
  const [watchingTitle, stopWatching] = watchingActions[key] ?? watchingActions.en
  const [conversations, switchConversation, createdChoose] = switcher[key] ?? switcher.en
  const [ended, reported, opened, closed, update] = eventWords[key] ?? eventWords.en
  const copy = coordinatorCopy[key] ?? coordinatorCopy.en
  const intro = introCopy[key] ?? introCopy.en
  const [settingHint, settingReadOnly, settingUpdate, settingError, settingReadFailed] = settingCopy[key] ?? settingCopy.en
  const [discardQuestion, discard] = discardNotes[key] ?? discardNotes.en
  const [changes, changed, undone, editor, external, unknown, noTime, noFile] = noticeCopy[key] ?? noticeCopy.en
  const notice = { changes, changed, undone, editor, external, unknown, noTime, noFile }
  const note = { ...(notes[key] ?? notes.en), discardQuestion, discard }
  const introduction = { ...intro, memory: intro.memory.replace('{notes}', `⋯ › ${note.title}`) }
  // Counts are integers. French also uses the singular for zero; the other five
  // languages' existing count phrases are invariant (including Russian's label).
  const watching = (n: number) => (n === 1 || key === 'fr' && n === 0 ? copy.watchingOne : copy.watching).replace('{n}', String(n))
  const action = (tool?: string, status?: string) => status === 'completed' ? tool === 'memory_read' ? note.read : (actions[key] ?? actions.en)[dodoTools.findIndex(t => t === tool)] ?? S.callStatus.completed : status === 'failed' ? S.callStatus.failed : status === 'in_progress' ? S.callStatus.in_progress : update
  const event = (name: string) => name === 'notes.undone' ? (noteEvents[key] ?? noteEvents.en)[0] : name === 'notes.changed' ? (noteEvents[key] ?? noteEvents.en)[1] : name === 'session.turn_end' ? ended : name === 'session.report' ? reported : name === 'interaction.opened' ? opened : name === 'interaction.closed' ? closed : update
  return { ...(languages[key] ?? languages.en), ...copy, introduction, settingHint, settingReadOnly, settingUpdate, settingError, settingReadFailed, watchingTitle, stopWatching, watching, conversations, switchConversation, createdChoose, reports, scope, updateCompanion, forbidden, action, event, notice, note, archivedLabel: archivedLabel[key] ?? archivedLabel.en, deletedLabel: deletedLabel[key] ?? deletedLabel.en }
}
