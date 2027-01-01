import { defineStore } from 'pinia'
import { apiData, http } from '@/lib/http'

export interface Brand {
  name: string
  subtitle: string
  title: string
  description: string
  logo: string
  color: string
  helpUrl: string
  locale: 'zh-CN' | 'en'
}
interface VersionedBrand { value: Brand; revision: number }

export const useBrandStore = defineStore('brand', {
  state: () => ({
    value: { name: '揽星控制台', subtitle: 'Operations Atelier', title: '工作台', description: '', logo: '', color: '#b8322a', helpUrl: '', locale: 'zh-CN' } as Brand,
    revision: 0,
    pageName: '',
    error: '',
  }),
  actions: {
    title(name: string) {
      this.pageName = name
      document.title = [name, this.value.name].filter(Boolean).join(' · ')
    },
    apply(data: VersionedBrand) {
      this.value = data.value
      this.revision = data.revision
      this.error = ''
      this.title(this.pageName)
      const root = document.documentElement
      root.style.setProperty('--primary', this.value.color)
      const rgb = [1, 3, 5].map(i => parseInt(this.value.color.slice(i, i + 2), 16))
      const lightness = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114
      root.style.setProperty('--primary-foreground', lightness > 150 ? '#171918' : '#ffffff')
      root.lang = this.value.locale
      http.defaults.headers.common['Accept-Language'] = this.value.locale
    },
    async load() {
      try { this.apply(await apiData<VersionedBrand>({ url: '/atelier/brand', timeout: 5000 })) }
      catch (reason) { this.error = reason instanceof Error ? reason.message : '品牌配置加载失败' }
    },
    async save(input: Brand, revision: number) {
      this.apply(await apiData<VersionedBrand>({ url: '/atelier/brand', method: 'PUT', data: { value: input, revision } }))
    },
  },
})
