import { ApiClient, createApiClient } from './api-client'
import { ApiClientConfig, ApiRequestOptions, ApiResponse } from './types'

// -------------------- RESOURCE BUILDER --------------------

type ResourceMethods<T, TCreate = Partial<T>, TUpdate = Partial<T>> = {
  list: (params?: Record<string, unknown>, options?: ApiRequestOptions) => Promise<ApiResponse<T[]>>
  get: (id: string | number, options?: ApiRequestOptions) => Promise<ApiResponse<T>>
  create: (data: TCreate, options?: ApiRequestOptions) => Promise<ApiResponse<T>>
  update: (id: string | number, data: TUpdate, options?: ApiRequestOptions) => Promise<ApiResponse<T>>
  patch: (id: string | number, data: Partial<TUpdate>, options?: ApiRequestOptions) => Promise<ApiResponse<T>>
  delete: (id: string | number, options?: ApiRequestOptions) => Promise<ApiResponse<void>>
}

interface ResourceConfig {
  basePath: string
  idParam?: string
  defaultOptions?: ApiRequestOptions
}

export function createResource<T, TCreate = Partial<T>, TUpdate = Partial<T>>(
  client: ApiClient,
  config: ResourceConfig
): ResourceMethods<T, TCreate, TUpdate> {
  const { basePath, idParam = 'id', defaultOptions = {} } = config

  const buildPath = (id?: string | number): string => {
    if (id !== undefined) {
      return `${basePath}/${id}`
    }
    return basePath
  }

  return {
    list: (params, options) => {
      let url = basePath
      if (params && Object.keys(params).length > 0) {
        const queryString = new URLSearchParams(
          Object.entries(params)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, String(v)])
        ).toString()
        url = `${basePath}?${queryString}`
      }
      return client.get<T[]>(url, { ...defaultOptions, ...options })
    },

    get: (id, options) => {
      return client.get<T>(buildPath(id), { ...defaultOptions, ...options })
    },

    create: (data, options) => {
      return client.post<T>(basePath, data, { ...defaultOptions, ...options })
    },

    update: (id, data, options) => {
      return client.put<T>(buildPath(id), data, { ...defaultOptions, ...options })
    },

    patch: (id, data, options) => {
      return client.patch<T>(buildPath(id), data, { ...defaultOptions, ...options })
    },

    delete: (id, options) => {
      return client.delete<void>(buildPath(id), { ...defaultOptions, ...options })
    },
  }
}

// -------------------- API BUILDER --------------------

type EndpointDefinition<TParams = void, TResponse = unknown, TBody = void> = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string | ((params: TParams) => string)
  defaultOptions?: ApiRequestOptions
}

type EndpointFunction<TParams, TResponse, TBody> = 
  TBody extends void
    ? TParams extends void
      ? (options?: ApiRequestOptions) => Promise<ApiResponse<TResponse>>
      : (params: TParams, options?: ApiRequestOptions) => Promise<ApiResponse<TResponse>>
    : TParams extends void
      ? (body: TBody, options?: ApiRequestOptions) => Promise<ApiResponse<TResponse>>
      : (params: TParams, body: TBody, options?: ApiRequestOptions) => Promise<ApiResponse<TResponse>>

type ApiDefinition = Record<string, EndpointDefinition<unknown, unknown, unknown>>

type ApiFromDefinition<T extends ApiDefinition> = {
  [K in keyof T]: T[K] extends EndpointDefinition<infer TParams, infer TResponse, infer TBody>
    ? EndpointFunction<TParams, TResponse, TBody>
    : never
}

export function createApi<T extends ApiDefinition>(
  client: ApiClient,
  definition: T
): ApiFromDefinition<T> {
  const api = {} as ApiFromDefinition<T>

  for (const [name, endpoint] of Object.entries(definition)) {
    (api as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      let params: unknown
      let body: unknown
      let options: ApiRequestOptions = {}

      // Parse arguments based on method and path type
      const hasPathParams = typeof endpoint.path === 'function'
      const hasBody = ['POST', 'PUT', 'PATCH'].includes(endpoint.method)

      if (hasPathParams && hasBody) {
        params = args[0]
        body = args[1]
        options = (args[2] as ApiRequestOptions) ?? {}
      } else if (hasPathParams) {
        params = args[0]
        options = (args[1] as ApiRequestOptions) ?? {}
      } else if (hasBody) {
        body = args[0]
        options = (args[1] as ApiRequestOptions) ?? {}
      } else {
        options = (args[0] as ApiRequestOptions) ?? {}
      }

      const path = typeof endpoint.path === 'function'
        ? endpoint.path(params)
        : endpoint.path

      const mergedOptions: ApiRequestOptions = {
        ...endpoint.defaultOptions,
        ...options,
        method: endpoint.method,
      }

      if (hasBody) {
        mergedOptions.body = body
      }

      return client.request(path, mergedOptions)
    }
  }

  return api
}

// -------------------- TYPED API FACTORY --------------------

interface ApiFactoryOptions extends ApiClientConfig {
  resources?: Record<string, ResourceConfig>
}

export function createApiFactory(options: ApiFactoryOptions) {
  const client = new ApiClient(options)
  
  const resources: Record<string, ResourceMethods<unknown>> = {}
  
  if (options.resources) {
    for (const [name, config] of Object.entries(options.resources)) {
      resources[name] = createResource(client, config)
    }
  }

  return {
    client,
    resources,
    createResource: <T, TCreate = Partial<T>, TUpdate = Partial<T>>(
      config: ResourceConfig
    ) => createResource<T, TCreate, TUpdate>(client, config),
    createApi: <T extends ApiDefinition>(definition: T) => createApi(client, definition),
  }
}

// -------------------- ENDPOINT HELPERS --------------------

export const endpoint = {
  get: <TParams = void, TResponse = unknown>(
    path: string | ((params: TParams) => string),
    defaultOptions?: ApiRequestOptions
  ): EndpointDefinition<TParams, TResponse, void> => ({
    method: 'GET',
    path,
    defaultOptions,
  }),

  post: <TParams = void, TResponse = unknown, TBody = unknown>(
    path: string | ((params: TParams) => string),
    defaultOptions?: ApiRequestOptions
  ): EndpointDefinition<TParams, TResponse, TBody> => ({
    method: 'POST',
    path,
    defaultOptions,
  }),

  put: <TParams = void, TResponse = unknown, TBody = unknown>(
    path: string | ((params: TParams) => string),
    defaultOptions?: ApiRequestOptions
  ): EndpointDefinition<TParams, TResponse, TBody> => ({
    method: 'PUT',
    path,
    defaultOptions,
  }),

  patch: <TParams = void, TResponse = unknown, TBody = unknown>(
    path: string | ((params: TParams) => string),
    defaultOptions?: ApiRequestOptions
  ): EndpointDefinition<TParams, TResponse, TBody> => ({
    method: 'PATCH',
    path,
    defaultOptions,
  }),

  delete: <TParams = void, TResponse = void>(
    path: string | ((params: TParams) => string),
    defaultOptions?: ApiRequestOptions
  ): EndpointDefinition<TParams, TResponse, void> => ({
    method: 'DELETE',
    path,
    defaultOptions,
  }),
}

// -------------------- EXAMPLE USAGE --------------------

/*
// Define your API
const api = createApi(client, {
  getUsers: endpoint.get<void, User[]>('/users'),
  getUser: endpoint.get<{ id: string }, User>(({ id }) => `/users/${id}`),
  createUser: endpoint.post<void, User, CreateUserDto>('/users'),
  updateUser: endpoint.put<{ id: string }, User, UpdateUserDto>(({ id }) => `/users/${id}`),
  deleteUser: endpoint.delete<{ id: string }>(({ id }) => `/users/${id}`),
})

// Use it
const users = await api.getUsers()
const user = await api.getUser({ id: '123' })
const newUser = await api.createUser({ name: 'John', email: 'john@example.com' })
await api.deleteUser({ id: '123' })

// Or use resources
const userResource = createResource<User>(client, { basePath: '/users' })
const users = await userResource.list({ page: 1, limit: 10 })
const user = await userResource.get('123')
const newUser = await userResource.create({ name: 'John' })
await userResource.delete('123')
*/
