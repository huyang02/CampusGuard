import {HttpError,request,type Area,type Task} from './api'

export type Stop={pointId:string; templateVersionId:string; seq:number}
export type Route={id:string; areaId:string; name:string; version:number; status:'active'|'retired'}
export type Inspector={id:string; name:string}
export type Place={id:string; areaId:string; name:string; enabled:boolean; code:string}
export type Standard={id:string; areaId:string; name:string; latestVersionId?:string}
export type Cycle={type:'once';serviceDate:string}|{type:'weekly';from:string;to:string;weekdays:number[]}
export type Timing={startLocal:string;endLocal:string}
export type Plan=Timing & {
  id:string;version:number;areaId:string;ownerId:string;shiftKey:string
  schedule:Cycle;status:'draft'|'active'|'paused';pointCount:number
  routeId?:string;routeVersion?:number
}
export type FullPlan=Plan & {points:Stop[]}
export type Receipt={planId:string;version:number;taskIds:string[]}
export type Slot=Pick<Task,'id'|'startAt'|'dueAt'>
export type Catalog={areas:Area[];routes:Route[];points:Place[];standards:Standard[]}

export const DAY=86400000
export const iso=(date:number)=>new Date(date).toISOString().slice(0,10)
export const today=()=>iso(Date.now()+8*3600000)
export const period=(p:Timing)=>p.startLocal+' – '+(p.endLocal<p.startLocal?'次日 ':'')+p.endLocal
export const dates=(c:Cycle)=>c.type==='once'?[c.serviceDate,c.serviceDate]:[c.from,c.to]
export const weekDays='一二三四五六日'
export function describe(c:Cycle){
  return c.type==='once'?c.serviceDate:c.from+' 至 '+c.to+' · 每周'+c.weekdays.map(i=>weekDays[i-1]).join('、')
}
export function starts(c:Cycle,from:string,to:string){
  const [a,b]=dates(c)
  const result:string[]=[]
  const first=Date.parse(from),last=Date.parse(to)
  if(!from||!to||from<a||to>b||to<from||last-first>=31*DAY)return result
  for(let d=first;d<=last;d+=DAY){
    if(c.type==='once'||c.weekdays.includes(new Date(d).getUTCDay()||7))result.push(iso(d))
  }
  return result
}
export function conflicts(plan:Plan,days:string[],other:Slot[]){
  // starts() returns increasing service dates. Keep touching endpoints disjoint.
  const overnight=plan.startLocal>plan.endLocal?DAY:0
  const windows=days.map(day=>({
    start:Date.parse(day+'T'+plan.startLocal+':00+08:00'),
    end:Date.parse(day+'T'+plan.endLocal+':00+08:00')+overnight
  }))
  return other.filter(t=>{
    const start=Date.parse(t.startAt),end=Date.parse(t.dueAt)
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw new Error('候选班次时间无效，请重新核对')
    let lo=0,hi=windows.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(windows[mid].end<=start)lo=mid+1
      else hi=mid
    }
    return lo<windows.length&&windows[lo].start<end
  })
}
export function within(areas:Area[],root:string){
  const set=new Set([root])
  for(let size=0;size!==set.size;){
    size=set.size
    for(const a of areas)if(a.parentId&&set.has(a.parentId))set.add(a.id)
  }
  return set
}
export {all} from './api'

// One logical action keeps its exact body and requestId until the server confirms the result.
export function mutation(){
  let last:{key:string;body:string}|undefined
  return async function send<T>(path:string,input:object,signal:AbortSignal){
    const key=path+JSON.stringify(input)
    if(last?.key!==key)last={key,body:JSON.stringify({...input,requestId:crypto.randomUUID()})}
    const body=last.body
    const {token}=await request<{token:string}>('/csrf',{signal})
    try{
      const value=await request<T>(path,{method:'POST',signal,body,
        headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token}})
      last=undefined
      return value
    }catch(e){
      if(e instanceof HttpError && e.status<500) throw e
      throw new Error('结果尚未确认，请保持原内容重试，或刷新后核对记录')
    }
  }
}
export function problem(e:unknown,expired:(msg:string)=>void){
  if(e instanceof HttpError && (e.status===401||e.status===403))expired(e.message)
  return e instanceof Error && e.name==='Error'?e.message:'无法读取排班数据，请刷新重试'
}

// Keep the same input controls attached to each item when its position changes.
export function editorKeys(){
  const keys=new WeakMap<object,number>()
  let id=0
  return (item:object)=>{
    if(!keys.has(item))keys.set(item,++id)
    return keys.get(item)!
  }
}
