import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { useBrandStore } from './stores/brand'
import { useThemeStore } from './stores/theme'
import './styles/tailwind.css'
import './styles/app.scss'

// Remove credentials saved by older builds, including for users with an active session.
localStorage.removeItem('ruoyi-atelier-remember')

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
const brand = useBrandStore(pinia)
router.afterEach(to => brand.title(String(to.meta.title || '')))
useThemeStore(pinia).apply()
void brand.load().finally(() => {
  app.use(router)
  app.mount('#app')
})
