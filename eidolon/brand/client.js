// Classic browser module. The build substitutes the product name and vector paths before packaging.
window.__ModuleLoader__.load({
  id: '@eidolon-apps/dsh-brand',
  factory(require) {
    const { createElement: element } = require('react')
    const paths = ['__STUDIO_PATHS__']
    const name = '__STUDIO_NAME__'
    function StudioMark({ size }) {
      return element('svg', {
        width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': true,
        'data-studio-mark': '', fill: 'light-dark(#6746df, #ad9aff)',
      }, ...paths.map(d => element('path', { key: d, d })))
    }
    function StudioName() {
      return element('span', { 'data-studio-name': '', style: { fontWeight: 600, whiteSpace: 'nowrap' } }, name)
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        for (const [slot, component] of [
          ['sidebar.brand.mark', StudioMark],
          ['sidebar.brand.name', StudioName],
          ['conversation.hero.brand.mark', StudioMark],
        ]) {
          ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot }, component)))
        }
      },
    }
  },
})
