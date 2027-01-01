import { defineStore } from 'pinia'

export type ToastTone = 'success' | 'error' | 'info' | 'warning'
export interface ToastMessage { id: number; title: string; description?: string; tone: ToastTone }

let toastId = 0

export const useToastStore = defineStore('toast', {
  state: () => ({ messages: [] as ToastMessage[] }),
  actions: {
    show(title: string, tone: ToastTone = 'info', description?: string) {
      const id = ++toastId
      this.messages.push({ id, title, description, tone })
      window.setTimeout(() => this.dismiss(id), 4200)
    },
    dismiss(id: number) {
      this.messages = this.messages.filter((item) => item.id !== id)
    },
  },
})
