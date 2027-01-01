import axios, { AxiosError, type AxiosRequestConfig } from 'axios'
import type { ApiResponse, PageResult } from '@/types/api'

import { apiRoot, accountKey, session } from './enterprise'

const TOKEN_KEY = accountKey('ruoyi-atelier-token')

export class ApiError extends Error {
  constructor(message: string, public code?: number, public requestId?: string) {
    super(requestId && Number(code) >= 500 ? message + '　请求编号 ' + requestId : message)
    this.name = 'ApiError'
  }
}

export const http = axios.create({
  baseURL: apiRoot,
  timeout: 15_000,
})

http.interceptors.request.use((config) => {
  const token = session.getItem(TOKEN_KEY)
  if (token && config.baseURL === apiRoot) config.headers.Authorization = `Bearer ${token}`
  return config
})

http.interceptors.response.use(
  async (response) => {
    if (response.config.responseType === 'blob' || response.config.responseType === 'arraybuffer') {
      const contentType = String(response.headers?.['content-type'] || '')
      if (response.data instanceof Blob && contentType.includes('application/json')) {
        // 会话过期或权限不足时后端返回的是 JSON 错误体而不是文件流,不能存成文件
        const body = JSON.parse(await response.data.text()) as ApiResponse
        if (body?.code === 401) window.dispatchEvent(new CustomEvent('session-expired'))
        throw new ApiError(body?.msg || '请求未成功', body?.code, response.headers['x-request-id'])
      }
      return response
    }
    const body = response.data as ApiResponse
    if (body?.code !== undefined && body.code !== 200) {
      if (body.code === 401) window.dispatchEvent(new CustomEvent('session-expired'))
      throw new ApiError(body.msg || '请求未成功', body.code, response.headers['x-request-id'])
    }
    return response
  },
  (error: AxiosError<ApiResponse>) => {
    const message = error.response?.data?.msg || (error.code === 'ECONNABORTED' ? '请求超时，请稍后重试' : error.message)
    throw new ApiError(message, error.response?.data?.code || error.response?.status, error.response?.headers['x-request-id'])
  },
)

export function tokenStorage() {
  return {
    get: () => session.getItem(TOKEN_KEY) || '',
    set: (token: string) => session.setItem(TOKEN_KEY, token),
    clear: () => session.removeItem(TOKEN_KEY),
  }
}

export async function apiData<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await http.request<ApiResponse<T>>(config)
  return response.data.data as T
}

export async function apiBody<T extends object = Record<string, unknown>>(config: AxiosRequestConfig): Promise<ApiResponse & T> {
  const response = await http.request<ApiResponse & T>(config)
  return response.data
}

export async function apiPage<T>(url: string, params?: Record<string, unknown>): Promise<PageResult<T>> {
  const body = await apiBody<{ rows: T[]; total: number }>({ url, method: 'GET', params })
  return { rows: (body.rows || []) as T[], total: Number(body.total || 0) }
}

export async function downloadFile(url: string, data: Record<string, unknown>, filename: string) {
  const response = await http.post(url, new URLSearchParams(Object.entries(data).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)])), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    responseType: 'blob',
  })
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(response.data)
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(anchor.href)
}

export async function downloadGetFile(url: string, params: Record<string, unknown>, filename: string) {
  const response = await http.get(url, { params, responseType: 'blob' })
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(response.data)
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(anchor.href)
}
