import { onBeforeUnmount, ref } from 'vue'

export type Theme = 'dark' | 'light'
const read = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

/** Reactive view of <html data-theme>, which ThemeToggle changes. */
export function useTheme() {
  const theme = ref<Theme>(read())
  const obs = new MutationObserver(() => (theme.value = read()))
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  onBeforeUnmount(() => obs.disconnect())
  return theme
}
