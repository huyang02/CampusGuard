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
  if(!res.ok&&res.status!==304){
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
    let message=msg
    if([403,404,409,422].includes(res.status)){
      try{
        const detail=await res.json()
        if(typeof detail?.message==='string'&&detail.message)message=detail.message
      }catch{
        if(!options.signal?.aborted)console.warn('[CampusGuard] response.invalid',res.status,traceId(res)||'-')
      }
    }
    throw new HttpError(res.status,message,traceId(res))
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

async function session(route:string, params:Record<string,string>,signal:AbortSignal){
  const {token} = await request<{token:string}>('/csrf',{signal})
  signal.throwIfAborted()
  return request<void>(route,{method:'POST',headers:{'X-CSRF-TOKEN':token},body:new URLSearchParams(params),signal})
}

export async function all<T extends {id:string},P extends Page<T>=Page<T>>(path:string,signal:AbortSignal,onPage?:(page:P)=>void):Promise<T[]>{
  const rows=new Map<string,T>()
  let total:number|undefined
  const base=path+(path.includes('?')?'&':'?')+'size=100&page='
  for(let page=1;;page++){
    const data=await request<P>(base+page,{signal})
    total??=data.total
    if(data.page!==page||total!==data.total||!Number.isSafeInteger(total)||total<0||
        data.items.length!==Math.min(100,total-rows.size))throw new Error('列表已变化，请刷新后重试')
    for(const item of data.items)rows.set(item.id,item)
    if(rows.size!==Math.min(page*100,total))throw new Error('列表已变化，请刷新后重试')
    onPage?.(data)
    if(total===rows.size)return [...rows.values()]
  }
}

export const api = {
  login:(username:string,password:string,signal:AbortSignal)=>session('/sessions',{username,password},signal),
  logout:(signal:AbortSignal)=>session('/sessions/logout',{},signal),
  me:(signal:AbortSignal)=>request<User>('/me',{signal}),
  areas:(signal:AbortSignal)=>all<Area>('/areas',signal),
  tasks:(params:URLSearchParams,signal:AbortSignal)=>request<Page<Task>>('/tasks?'+params,{signal}),
  detail:(id:string,signal:AbortSignal)=>request<Detail>('/tasks/'+encodeURIComponent(id),{signal})
}
