export type User = {
  id: string
  name: string
  grants: {areaId: string; areaName: string; role: 'admin'}[]
  permissions: string[]
}
export type Area = {id:string; name:string; type:string; parentId?:string}
export type Page<T> = {items:T[]; total:number; page:number}
export type Task = {
  id:string; version:number; serviceDate:string; shiftKey:string; startAt:string; dueAt:string
  areaName:string; routeName?:string; buildingNames:string[]
  assigneeNames?:string[]; total:number; checked:number; overdue:boolean
  status:'pending'|'in_progress'|'cancelled'|'completed'
}
export type Point = {
  id:string; name:string; seq:number; assigneeName?:string; floorName?:string; buildingName?:string
  status:'inspected'|'blocked'|'verified'|'pending'|'makeup'
  abnormal:boolean; changeReason?:string; distance?:number
  items:{key:string; name:string; standard:string}[]
}
export type Detail = Task & {points:Point[]}

export class HttpError extends Error {
  constructor(readonly status:number, message:string, readonly traceId?:string){ super(message) }
}

function traceId(res:Response){
  const value=res.headers.get('X-Trace-Id')
  return value&&/^[0-9a-f]{32}$/.test(value)?value:undefined
}

export async function trackedFetch(url:string,options:RequestInit){
  const res=await fetch(url,options)
  if(!res.ok){
    const id=traceId(res)
    if(id)console.info('[CampusGuard] HTTP',res.status,'traceId='+id)
  }
  return res
}

export async function response(route:string, options:RequestInit={}):Promise<Response> {
  const res = await trackedFetch('/api/admin/v1'+route, {...options, cache:'no-store', credentials:'same-origin',
    signal:options.signal ? AbortSignal.any([options.signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)})
  if(!res.ok){
    const msg = res.status===429?'尝试次数过多，请稍后再试':
      res.status===403?'权限已变化或页面已过期，请重新加载':
      res.status===401?'登录已失效，请重新登录':
      res.status===422?'查询条件无效，请核对日期和范围':'服务暂时不可用，请稍后重试'
    const detail=[403,404,409,422].includes(res.status)?await res.json().catch(()=>null):null
    throw new HttpError(res.status,detail?.message||msg,traceId(res))
  }
  return res
}

export async function request<T>(route:string, options:RequestInit={}):Promise<T> {
  const res=await response(route,options)
  if(res.status===204)return undefined as T
  try{
    return await res.json()
  }catch(error){
    if(options.signal?.aborted || (error instanceof DOMException && ['AbortError','TimeoutError'].includes(error.name)))throw error
    const id=traceId(res)
    if(id)console.info('[CampusGuard] HTTP',res.status,'traceId='+id)
    throw new HttpError(res.status,'服务返回的数据无法解析，请重试',id)
  }
}

async function session(route:string, params:Record<string,string>){
  const {token} = await request<{token:string}>('/csrf')
  return request<void>(route,{method:'POST',headers:{'X-CSRF-TOKEN':token},body:new URLSearchParams(params)})
}

export const api = {
  login:(username:string,password:string)=>session('/sessions',{username,password}),
  logout:()=>session('/sessions/logout',{}),
  me:()=>request<User>('/me'),
  async areas(signal:AbortSignal){
    const areas:Area[]=[]
    for(let page=1;;page++){
      const result=await request<Page<Area>>('/areas?size=100&page='+page,{signal})
      areas.push(...result.items)
      if(areas.length>=result.total || !result.items.length) return areas
    }
  },
  tasks:(params:URLSearchParams,signal:AbortSignal)=>request<Page<Task>>('/tasks?'+params,{signal}),
  detail:(id:string,signal:AbortSignal)=>request<Detail>('/tasks/'+encodeURIComponent(id),{signal})
}
