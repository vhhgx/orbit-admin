const key = 'atelier.current-company'
const selected = new URLSearchParams(location.search).get('tenant')
export const companyId = selected === null ? sessionStorage.getItem(key) || '' : selected.trim().toLowerCase()
export const validCompany = (id: string) => /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(id)
if (selected !== null) sessionStorage.setItem(key, companyId)
export const apiRoot = companyId ? '/dev-api/t/' + (validCompany(companyId) ? companyId : 'invalid-company') : '/dev-api'
export const accountKey = (name: string) => companyId ? name + ':' + companyId : name
export const session = companyId ? sessionStorage : localStorage
export const workspaceKey = () => accountKey('ruoyi-atelier-workspace-tabs') + ':' + (session.getItem(accountKey('atelier.member')) || 'guest')
export function selectCompany(id: string) {
  id = id.trim().toLowerCase()
  if (id && !validCompany(id)) return false
  sessionStorage.setItem(key, id)
  location.replace('/login')
  return true
}
