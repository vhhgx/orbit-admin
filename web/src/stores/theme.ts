import { defineStore } from 'pinia'

export type ThemeMode = 'light' | 'dark'

const STORAGE_KEY = 'ruoyi-atelier-theme'

function readInitialMode(): ThemeMode {
  return window.localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light'
}

export const useThemeStore = defineStore('theme', {
  state: () => ({ mode: readInitialMode() as ThemeMode }),
  actions: {
    apply() {
      document.documentElement.classList.toggle('dark', this.mode === 'dark')
    },
    set(mode: ThemeMode) {
      this.mode = mode
      window.localStorage.setItem(STORAGE_KEY, mode)
      this.apply()
    },
    toggle() {
      this.set(this.mode === 'dark' ? 'light' : 'dark')
    },
  },
})
