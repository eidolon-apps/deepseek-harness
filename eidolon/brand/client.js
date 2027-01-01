// Classic browser module. The build substitutes the product name and vector paths before packaging.
window.__ModuleLoader__.load({
  id: '@eidolon-apps/dsh-brand',
  factory(require) {
    const { createElement: element, useState, useEffect, useRef } = require('react')
    const paths = ['__STUDIO_PATHS__']
    const name = '__STUDIO_NAME__'
    const version = '__STUDIO_VERSION__'
    const ns = 'studio.welcome'
    const infra = '@eidolon-apps/dsh-infra'
    const slogans = '__STUDIO_SLOGANS__'
    const copy = {
      zh: { slogan:slogans.zh, local:'先在本机使用', models:'配置自己的模型', compute:'连接 Eidolon Infra',
        account:'管理云端算力的登录、站点和授权。', unavailable:'算力账号组件不可用，请检查 Infra 插件。',
        reset:'凭据已重置，请重新配置需要的模型和算力账号。', error:'无法保存首次使用设置，请检查本机目录权限。' },
      en: { slogan:slogans.en, local:'Continue locally', models:'Configure your own model', compute:'Connect Eidolon Infra',
        account:'Manage your compute account, site and permissions.', unavailable:'Compute account unavailable. Check the Infra plugin.',
        reset:'Credentials were reset. Configure your models and compute account again.', error:'Cannot save your choice. Check local folder permissions.' },
    }
    function StudioMark({ size }) {
      return element('svg', {
        width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': true,
        'data-studio-mark': '', fill: 'light-dark(#6746df, #ad9aff)',
      }, ...paths.map(d => element('path', { key: d, d })))
    }
    function StudioName() {
      return element('span', { 'data-studio-name': '', style: { fontWeight: 600, whiteSpace: 'nowrap' } }, name)
    }
    function StudioVersion({ t }) {
      return element('div', { 'data-studio-version': '', style: {
        padding: '16px 0', color: 'var(--dsw-alias-label-primary)', fontSize: 14, lineHeight: '22px', overflowWrap: 'anywhere',
      } }, t('general.currentVersion', { version: name + ' ' + version }))
    }
    function InfraAccount({ view, renderFactorySlot, t }) {
      if (view === 'summary') return t('account')
      return renderFactorySlot('connector.account', { account:infra, presentation:'section' }, { fallback:t('unavailable') })
    }
    function Welcome({ t, complete, openSection, compute }) {
      const dialog = useRef(null)
      const [state, setState] = useState('loading')
      const [busy, setBusy] = useState(false)
      const [failed, setFailed] = useState(false)
      const finish = useRef(complete)
      finish.current = complete
      useEffect(() => {
        let active = true
        async function check() {
          const status = await window.studioWelcome.read()
          const skip = status === 'done' || (status === 'new' && await window.dshOnboarding.hasApiKey())
          if (!active) return
          if (skip) finish.current()
          else setState(status)
        }
        void check().catch(() => { if (active) setState('new') })
        return () => { active = false }
      }, [])
      useEffect(() => {
        if (state === 'loading') return
        const node = dialog.current
        node.showModal()
        return () => node.close()
      }, [state])
      if (state === 'loading') return null
      async function choose(target) {
        if (busy) return
        setBusy(true)
        try { await window.studioWelcome.finish() }
        catch {
          setBusy(false)
          setFailed(true)
          return
        }
        finish.current()
        if (target === 'models') openSection('models')
        if (target === 'compute') compute()
      }
      const button = (id, key, primary = false) => element('button', {
        type:'button', id, disabled:busy, onClick:()=>void choose(key),
        style:{display:'block',width:'100%',height:44,borderRadius:12,marginTop:12,fontSize:14,fontWeight:550,
          background:primary?'#6746df':'transparent',color:primary?'white':'inherit',
          border:key==='models'?'1px solid color-mix(in srgb,currentColor 18%,transparent)':'none',cursor:'pointer'},
      },t(key))
      return element('dialog',{ref:dialog,'aria-labelledby':'studio-title','data-studio-welcome':'',
        onCancel:event=>{event.preventDefault(); void choose('local')},
        style:{width:'min(420px,92vw)',maxHeight:'90vh',margin:'auto',padding:'40px 36px 24px',textAlign:'center',
          border:0,borderRadius:24,background:'light-dark(white,#232326)',color:'light-dark(#17171c,#f6f5fa)',
          boxShadow:'0 15px 64px #0c082933',overflow:'auto'}},
        element(StudioMark,{size:48}),
        element('h1',{id:'studio-title',style:{fontSize:23,fontWeight:650,margin:'16px 0 8px'}},name),
        element('p',{style:{fontSize:15,opacity:0.72,marginBottom:32}},t('slogan')),
        state==='reset' && element('p',{role:'status'},t('reset')),
        failed && element('p',{role:'alert'},t('error')),
        button('skip-key','local',true),button('configure-models','models'),button('connect-infra','compute'))
    }
    return {
      inject: ['slots','locale'],
      apply(ctx) {
        if (window.studioWelcome) {
          ctx.effect(() => ctx.locale.register(ns, copy))
          ctx.effect(() => ctx.slots.inject('plugins.item', () => ctx.slots.register({
            name:'plugins.item',id:infra,locale:ns,label:()=>'Eidolon Infra',order:5,
          },InfraAccount)))
          ctx.effect(() => ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
            name:'settings.onboarding',id:'studio-welcome',order:-200,locale:ns,
            inject:()=>({compute:()=>ctx.get('pluginNavigation').openItem(infra)}),
          },Welcome)))
        }
        ctx.effect(() => ctx.slots.inject('settings.general.group.updates.item', () => ctx.slots.register({
          name: 'settings.general.group.updates.item', id: 'current-version', order: 101, priority: -1, locale: 'settings',
        }, StudioVersion)))
        // LiveShare owns the viewer name and link at -10. Only the mark follows Studio there.
        for (const [slot, component, priority] of [
          ['sidebar.brand.mark', StudioMark, -20],
          ['sidebar.brand.name', StudioName, 0],
          ['conversation.hero.brand.mark', StudioMark, 0],
        ]) {
          ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, priority }, component)))
        }
      },
    }
  },
})
