import type {Area,Page} from './api'
import type {Place,Stop,Route,Standard} from './planning'

export type Check={key:string;name:string;category:string;standard:string;minAbnormalPhotos:number}
export type Definition=Standard & {version:number}
export type Revision={id:string;revision:number;items:Check[]}
export type Line={id:string;revision:number;name:string;points:Stop[]}
export type Reference={id:string;templateId:string;revision:number}
export type Library={areas:Area[];names:Map<string,string>;templates:Definition[];routes:Route[]}
export type Labels={places:Map<string,string>;standards:Map<string,string>}
export type HistoryPage=Page<Line> & {
  pointLabels:Record<string,Omit<Place,'id'>>
  standardLabels:Record<string,{name:string;revision:number}>
}
export type Mode='template'|'check'|'route'|'retire'
export type Entry={key:string;title:string;text:string}

export function areaNames(areas:Area[]){
  const index=new Map(areas.map(a=>[a.id,a]))
  return new Map(areas.map(a=>{
    const names=[a.name]
    let parent=a.parentId
    while(parent&&names.length<3){
      const item=index.get(parent)
      if(!item)break
      names.unshift(item.name)
      parent=item.parentId
    }
    return [a.id,names.join(' / ')]
  }))
}
export function areaName(lib:Library,id:string){
  return lib.names.get(id)||'#'+id
}
export function placeName(lib:Library,p:Omit<Place,'id'>){
  return areaName(lib,p.areaId)+' · '+p.name+' ('+p.code+')'+(p.enabled?'':' · 已停用')
}
export function standardName(id:string,name:string,revision:number){
  return name+' · 第 '+revision+' 版 (#'+id+')'
}
export function entries(labels:Labels,version?:Line|Revision):Entry[]{
  if(!version)return []
  if('points' in version)return version.points.map(p=>({
    key:p.pointId,title:labels.places.get(p.pointId)||'#'+p.pointId,
    text:labels.standards.get(p.templateVersionId)||'标准版本 #'+p.templateVersionId
  }))
  return version.items.map(c=>({key:c.key,title:c.name+' · '+c.category,
    text:c.standard+' · 异常至少 '+c.minAbnormalPhotos+' 张照片 · '+c.key}))
}

// Use stable item keys or point IDs so a reorder is distinct from a replacement.
export function changes(before:Entry[],after:Entry[]){
  const rows:{kind:'新增'|'移除'|'修改'|'调序';text:string}[]=[]
  const positions=new Map(before.map((item,i)=>[item.key,i]))
  const retained=new Set(after.map(item=>item.key))
  for(const [i,item] of after.entries()){
    const j=positions.get(item.key)
    if(j===undefined){rows.push({kind:'新增',text:item.title});continue}
    const old=before[j]
    if(j!==i)rows.push({kind:'调序',text:item.title+' · 第 '+(j+1)+' 项 → 第 '+(i+1)+' 项'})
    if(old.title!==item.title||old.text!==item.text)
      rows.push({kind:'修改',text:old.title+' / '+old.text+' → '+item.title+' / '+item.text})
  }
  for(const old of before)if(!retained.has(old.key))rows.push({kind:'移除',text:old.title})
  return rows
}
