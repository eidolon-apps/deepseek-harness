/** Mounted by the desktop brand's classic client module. */
function registerConnections(ctx, require) {
  const { createElement: h, useState, useEffect, useRef } = require('react')
  const zh = {
    own:'配置自己的模型', nav:'连接', title:'Eidolon Infra', models:'共享模型', compute:'云训练',
    intro:'按需连接工作空间。授权本身不会上传项目或启动付费任务。',
    modelHint:'调用所选环境中的共享模型，费用计入相应工作空间。',
    trainingHint:'允许在指定环境部署、运行代码和读写训练卷。请只选择独立的训练环境。',
    computeReady:'已授权。预览版提交任务仍需单独连接插件中的 CLI 账号。',
    available:'个可用模型', connect:'连接', revoke:'断开', cancel:'取消', retry:'重新检查', open:'重新打开浏览器',
    waiting:'请在系统浏览器中登录或注册，选择工作空间并确认权限。', pending:'正在检查连接…',
    setup:'此预览版尚未配置 Connect 服务。可在「模型」中使用自己的密钥。',
    details:'站点配置', help:'请在 Studio 的 eidolon-infra 目录中配置 studio-connect.json，再重新检查。',
    invalid:'服务地址、权限或返回信息不匹配，请核对站点配置。', unavailable:'暂时无法访问连接服务。请检查网络并重试。',
    busy:'另一项连接操作正在进行。', expired:'授权已过期，请重新连接。', denied:'已拒绝授权，仍可在本机使用。',
    empty:'所选工作空间没有支持工具调用的共享模型，请更换环境或联系管理员。',
    uncertain:'本机连接已移除，未能确认远端撤销。请在 Infra 控制台检查已连接的应用。',
    'different-user':'当前连接属于其他账号。请先断开原账号，再连接新账号。',
    note:'本次启动内有效。断开连接不会停止已提交的任务。',
  }
  const en = {
    own:'Configure your own model', nav:'Connections', title:'Eidolon Infra', models:'Shared models', compute:'Cloud training',
    intro:'Choose the resources to connect. Connecting will not upload projects or start paid jobs.',
    modelHint:'Use shared models billed to the selected workspace.',
    trainingHint:'Allow deployment, execution and volume writes. Choose a dedicated training environment.',
    computeReady:'Authorized. Job submission in this preview still requires a separate CLI account connection in Plugins.',
    available:'available models', connect:'Connect', revoke:'Disconnect', cancel:'Cancel', retry:'Check again', open:'Reopen browser',
    waiting:'Sign in or register in your browser, select a workspace and confirm access.', pending:'Checking connections…',
    setup:'Connect is not configured for this preview. You can use your own key in Models.',
    details:'Site configuration', help:'Configure studio-connect.json in the Studio eidolon-infra folder and check again.',
    invalid:'Check the site configuration, permissions and response.', unavailable:'Cannot reach Connect. Check your network and retry.',
    busy:'Another connection is in progress.', expired:'Authorization expired. Please reconnect.', denied:'Access declined. Local work is still available.',
    empty:'No shared models with tool support. Choose another environment or contact an administrator.',
    uncertain:'Local connection removed. Check the Infra console to confirm revocation.',
    'different-user':'Disconnect the previous account before connecting another one.',
    note:'Connections last for this app session. Disconnecting will not stop submitted jobs.',
  }
  const ns = 'studio.connect'
  ctx.effect(() => ctx.locale.register(ns, {zh,en}))
  const t = ctx.locale.bind(ns)
  const secondary = 'var(--dsw-alias-label-secondary)'
  const hint = { color:secondary, fontSize:13, lineHeight:'20px', margin:0 }
  function Panel({ run, single, t }) {
    const [state, set] = useState()
    const [busy, setBusy] = useState(false)
    const lifetime = useRef()
    const link = useRef()
    const lock = useRef(false)
    async function request(operation, resource='models') {
      const signal = lifetime.current.signal
      if (lock.current || signal.aborted) return
      lock.current = true
      if (operation !== 'poll') setBusy(true)
      try {
        const next = await run({operation,resource},signal)
        if (signal.aborted) return
        if (operation === 'start' && next.link) {
          link.current = next.link
          window.open(next.link,'_blank','noopener,noreferrer')
        }
        if (!next.waiting) link.current = undefined
        set(next)
      } catch {
        if (!signal.aborted) set(previous=>({...previous,reason:'unavailable'}))
      } finally {
        if (!signal.aborted) { lock.current=false; setBusy(false) }
      }
    }
    useEffect(()=>{
      const controller = new AbortController()
      lifetime.current=controller
      lock.current=false
      void request('read')
      return ()=>controller.abort()
    },[])
    useEffect(()=>{
      if (state?.waiting && !state.reason && !busy) {
        const timer = setInterval(()=>void request('poll',state.waiting),1200)
        return ()=>clearInterval(timer)
      }
    },[state?.waiting,state?.reason,busy])
    const button = (label, action, disabled=false) => h('button',{type:'button',disabled:busy||disabled,onClick:action,style:{
      padding:'6px 14px', borderRadius:9, border:'1px solid color-mix(in srgb,currentColor 20%,transparent)',
      color:'inherit',font:'inherit',background:'transparent',cursor:busy||disabled?'default':'pointer',opacity:busy||disabled?0.5:1,
      whiteSpace:'nowrap',flexShrink:0,
    }},t(label))
    const row = (id) => {
      const grant = state?.[id]
      const waiting = state?.waiting===id
      const info = grant ? [grant.user,grant.workspace,...grant.environments].join(' · ') : t(id==='models'?'modelHint':'trainingHint')
      return h('section',{key:id,'data-studio-resource':id,style:{display:'flex',padding:'17px 0',gap:16,alignItems:'center',borderTop:'1px solid color-mix(in srgb,currentColor 12%,transparent)'}},
        h('div',{style:{flex:1,minWidth:0,overflowWrap:'anywhere'}},h('div',{style:{fontSize:14,fontWeight:550,marginBottom:5}},t(id)),
          h('p',{style:hint},info),grant&&h('p',{style:hint},id==='models'?grant.count+' '+t('available'):t('computeReady'))),
        waiting ? button('cancel',()=>request('cancel',id)) : grant ? button('revoke',()=>request('disconnect',id))
          : button('connect',()=>request('start',id),!state||!!state.waiting||state.reason==='setup'))
    }
    return h('div',{'data-studio-connect':single?'models':'all',style:{fontSize:14,lineHeight:'22px',padding:single?'8px 0':'0 0 24px',color:'var(--dsw-alias-label-primary)'}},
      !single&&h('h2',{style:{fontSize:18,fontWeight:600,margin:'0 0 10px'}},t('title')),
      !single&&h('p',{style:{...hint,marginBottom:22}},t('intro')),
      row('models'),!single&&row('compute'),
      h('div',{role:'status',style:{...hint,marginTop:6}},!state?t('pending'):state.reason?t(state.reason):state.waiting?t('waiting'):t('note')),
      state?.waiting&&link.current&&button('open',()=>window.open(link.current,'_blank','noopener,noreferrer')),
      state?.reason==='setup'&&!single&&h('details',{style:{...hint,marginTop:14}},h('summary',{style:{cursor:'pointer'}},t('details')),h('p',null,t('help'))),
      state?.reason&&h('div',{style:{marginTop:12,display:'flex',gap:10,flexWrap:'wrap'}},!single&&button('own',()=>window.dispatchEvent(new Event('studio-models'))),button('retry',()=>request('read'))))
  }
  const section = (slot,single) => ctx.slots.inject(slot,()=>ctx.slots.register({
    name:slot, id:'connections',order:12,locale:ns,label:()=>t('nav'),
    inject:()=>({single,async run(input,signal){
      const response=await ctx.remote.eidolonSettings.studio(input,signal)
      if (!response.ok) throw response.error
      return response.value
    }}),
  },Panel))
  ctx.effect(()=>section('settings.section',false))
  ctx.effect(()=>section('settings.models.footer',true))
}
