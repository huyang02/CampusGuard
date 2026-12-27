import {api,HttpError,type Task} from './api'
import {DAY,iso} from './planning'

export const states={pending:'待巡检',in_progress:'进行中',completed:'已完成',cancelled:'已取消'}
export const labels={...states,late:'已逾期'}
export const time=(stamp:string)=>new Date(Date.parse(stamp)+8*3600000).toISOString().slice(11,16)
export function period(task:Task){
  const next=iso(Date.parse(task.dueAt)+8*3600000)!==task.serviceDate
  return time(task.startAt)+' – '+(next?'次日 ':'')+time(task.dueAt)
}
export function tone(task:Task){
  if(task.status==='cancelled'||task.status==='completed')return task.status
  return task.overdue?'late':task.status
}
export const place=(task:Task)=>task.buildingNames.join('、')||task.areaName
export function startOfWeek(date:string){
  const ms=Date.parse(date)
  return ms-((new Date(ms).getUTCDay()+6)%7)*DAY
}

export function readSelection(){
  const p=new URLSearchParams(location.search)
  const date=p.get('week')||''
  const valid=/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&iso(Date.parse(date))===date
  const id=(key:string)=>/^[1-9]\d{0,18}$/.test(p.get(key)||'')?p.get(key)!:''
  const state=p.get('status')||''
  return {week:valid?date:'',area:id('area'),task:id('task'),view:p.get('view')==='list'?'list':'week',
    status:Object.hasOwn(labels,state)?state:''}
}

export function saveSelection(values:Record<string,string>){
  const url=new URL(location.href)
  for(const key of ['week','area','status','view','task']){
    if(values[key])url.searchParams.set(key,values[key])
    else url.searchParams.delete(key)
  }
  history.replaceState(history.state,'',url)
}

// A week is one result. Do not render partial pages or count a repeated ID twice.
export async function readWeek(filters:URLSearchParams,signal:AbortSignal){
  const limit=100
  for(let attempt=0;attempt<2;attempt++){
    let expected:number|undefined
    const found=new Map<string,Task>()
    for(let page=1;;page++){
      signal.throwIfAborted()
      const query=new URLSearchParams(filters)
      query.set('withAssignees','true')
      query.set('size',String(limit))
      query.set('page',String(page))
      const data=await api.tasks(query,signal)
      expected??=data.total
      if(data.page!==page||data.total!==expected||data.items.length!==Math.min(limit,expected-(page-1)*limit))break
      for(const task of data.items)found.set(task.id,task)
      if(found.size!==Math.min(expected,page*limit))break
      if(found.size===expected)return [...found.values()].sort((a,b)=>
        Date.parse(a.startAt)-Date.parse(b.startAt)||a.id.length-b.id.length||a.id.localeCompare(b.id))
    }
  }
  throw new HttpError(409,'班次在读取期间发生变化，请重新读取')
}
