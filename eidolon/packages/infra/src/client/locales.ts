/** Words of the Playground and of its entries in the conversation. */
import { startEn, startZh } from './start-copy.ts'
import { trialEn, trialZh } from './trial-copy.ts'

/** Dictionary shared by every part of the Playground. */
export const NS = 'eidolonTraining'

/** Simplified Chinese. Its keys are the dictionary. */
export const zh = {
  numberLocale: 'zh-CN',
  title: '训练场',
  description: '查看目标、每次试验和结论',
  openPlayground: '打开训练场',
  openInPlayground: '在训练场查看',
  openFiles: '看过的数据',
  refresh: '刷新训练场',
  retry: '重试',

  loading: '正在读取试验记录',
  reconnecting: '正在重新连接训练场…',
  disconnected: '和主机的连接断开了，重新连上后会自动刷新',
  stale: '刷新失败，现在显示的是上次读到的内容',
  forbidden: '你没有权限查看这个对话的试验记录',
  mismatch: '这份试验记录属于其他对话，或者已经失效',
  unavailable: '暂时读不到试验记录，请重试',
  emptyTitle: '描述你想要的模型，由 AI 完成训练',
  emptyHint: '在主对话里说出需求后，这里会出现目标、每次试验和结论。没有数据或代码，也能先讨论。',
  emptyUnavailable: '这个对话不能训练模型。请新建一个对话，再说出需求。',

  views: '查看方式',
  viewList: '列表',
  viewMap: '关系图',
  mapFrom: '{target}，在{source}的基础上改',
  mapUses: '{target}，用到{source}的结果',
  mapKeyFrom: '在它的基础上改',
  mapKeyUses: '用到它的结果',
  mapKeyboard: '按回车键或空格键查看这次试验',
  mapZoomIn: '放大',
  mapZoomOut: '缩小',
  mapFit: '显示全部',

  cpu: 'CPU',
  gpu: 'GPU × {count}',
  checking: '正在检查状态',
  preparing: '正在准备',
  installing: '正在安装依赖',
  deployed: '环境已就绪，正在核对',
  uploading: '正在上传数据',
  submitting: '正在提交',
  submitted: '已提交',
  queued: '排队中',
  executing: '程序运行中',
  saving: '正在保存',
  reloading: '正在读回结果',
  releasing: '正在确认资源已释放',
  unreachable: '暂时连不上训练服务，还不知道结果',
  checkingReceipt: '正在核对结果',

  added: '已放进对话框，改好后再发送。',
  duplicate: '对话框里已经有这段内容。',
  draftBlocked: '现在放不进去。等对话框可以输入后再试。',
  approvalInChat: '主对话里有一项申请等你批准，请先处理它。',

  approvalTrial: '运行试验',
  approvalTrialAgain: '重新运行试验',
  approvalRejected: '你没有批准。',
  approvalCancelled: '申请已取消。',
  approvalUnavailable: '没能拿到你的批准结果。',
  approvalInterrupted: '你批准了，但开始前被取消。',
  approvalOutdated: '你批准了，但试验内容已经改过。',
  approvalFailed: '你批准了，但运行时报错。',
  approvalNoSubmission: '没有占用算力。',
  approvalSubmissionUnknown: '不确定有没有开始，请先让 AI 核对，避免重复运行。',

  ...startZh,
  ...trialZh,
}

/** English. */
export const en: Record<keyof typeof zh, string> = {
  numberLocale: 'en-US',
  title: 'Playground',
  description: 'See the goal, every trial and its conclusion',
  openPlayground: 'Open Playground',
  openInPlayground: 'View in Playground',
  openFiles: 'Data already read',
  refresh: 'Refresh Playground',
  retry: 'Retry',

  loading: 'Loading trials',
  reconnecting: 'Reconnecting to Playground…',
  disconnected: 'Disconnected from the host. Trials refresh when it reconnects.',
  stale: 'Refresh failed. Showing what was read last.',
  forbidden: 'You don’t have access to the trials of this conversation.',
  mismatch: 'These trials belong to another conversation or are no longer available.',
  unavailable: 'Couldn’t read the trials. Try again.',
  emptyTitle: 'Describe the model you want. AI does the training',
  emptyHint: 'Say what you need in chat. The goal, every trial and its conclusion will appear here. You can start without data or code.',
  emptyUnavailable: 'This conversation cannot train models. Start a new one and say what you need.',

  views: 'View',
  viewList: 'List',
  viewMap: 'Map',
  mapFrom: '{target}, builds on {source}',
  mapUses: '{target}, reads the results of {source}',
  mapKeyFrom: 'Builds on it',
  mapKeyUses: 'Reads its results',
  mapKeyboard: 'Press Enter or Space to see this trial',
  mapZoomIn: 'Zoom in',
  mapZoomOut: 'Zoom out',
  mapFit: 'Show everything',

  cpu: 'CPU',
  gpu: 'GPU × {count}',
  checking: 'Checking status',
  preparing: 'Preparing',
  installing: 'Installing dependencies',
  deployed: 'Environment ready, checking it',
  uploading: 'Uploading data',
  submitting: 'Submitting',
  submitted: 'Submitted',
  queued: 'Queued',
  executing: 'Running the program',
  saving: 'Saving',
  reloading: 'Reading the results back',
  releasing: 'Checking that resources are released',
  unreachable: 'Can’t reach the training service. The outcome is unknown.',
  checkingReceipt: 'Checking the results',

  added: 'Added to the message box. Edit it before you send.',
  duplicate: 'This is already in the message box.',
  draftBlocked: 'This cannot be added now. Try again when you can type in this chat.',
  approvalInChat: 'A request in chat is waiting for your approval. Respond to it first.',

  approvalTrial: 'Run trial',
  approvalTrialAgain: 'Run trial again',
  approvalRejected: 'You did not approve it.',
  approvalCancelled: 'The request was cancelled.',
  approvalUnavailable: 'Your answer could not be obtained.',
  approvalInterrupted: 'You approved it, but it was cancelled before it started.',
  approvalOutdated: 'You approved it, but the trial had changed since.',
  approvalFailed: 'You approved it, but the run returned an error.',
  approvalNoSubmission: 'No compute was used.',
  approvalSubmissionUnknown: 'It may have started. Ask the AI to check before running it again.',

  ...startEn,
  ...trialEn,
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    eidolonTraining: keyof typeof zh
  }
}
