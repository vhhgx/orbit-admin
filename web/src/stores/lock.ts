import { defineStore } from 'pinia'

import { accountKey, session } from '@/lib/enterprise'
const LOCKED_KEY = accountKey('ruoyi-atelier-screen-locked')
const RETURN_PATH_KEY = accountKey('ruoyi-atelier-screen-return-path')

export const useLockStore = defineStore('lock', {
  state: () => ({
    locked: session.getItem(LOCKED_KEY) === 'true',
    returnPath: session.getItem(RETURN_PATH_KEY) || '/index',
  }),
  actions: {
    lock(path: string) {
      this.locked = true
      this.returnPath = path && path !== '/lock' ? path : '/index'
      session.setItem(LOCKED_KEY, 'true')
      session.setItem(RETURN_PATH_KEY, this.returnPath)
    },
    unlock() {
      this.locked = false
      this.returnPath = '/index'
      session.setItem(LOCKED_KEY, 'false')
      session.setItem(RETURN_PATH_KEY, '/index')
    },
  },
})
