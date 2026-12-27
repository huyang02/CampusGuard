import type {Area} from './api'
import type {Place,Stop,Route,Standard} from './planning'

export type Check={key:string;name:string;category:string;standard:string;minAbnormalPhotos:number}
export type Definition=Standard & {version:number}
export type Revision={id:string;revision:number;items:Check[]}
export type Line={id:string;revision:number;name:string;points:Stop[]}
export type Reference={id:string;templateId:string;revision:number}
export type Library={areas:Area[];templates:Definition[];routes:Route[];places:Place[];versions:Reference[]}
export type Mode='template'|'check'|'route'|'retire'
export type Entry={key:string;title:string;text:string}

export function areaName(lib:Library,id:string){
  const names:string[]=[]
  let a=lib.areas.find(x=>x.id===id)
  while(a&&names.length<3){
    names.unshift(a.name)
    const parent=a.parentId
    a=lib.areas.find(x=>x.id===parent)
  }
  return names.join(' / ')||'#'+id
}
export function placeName(lib:Library,id:string){
  const p=lib.places.find(x=>x.id===id)
  return p?areaName(lib,p.areaId)+' · '+p.name+' ('+p.code+')'+(p.enabled?'':' · 已停用'):'#'+id
}
export function standardName(lib:Library,id:string){
  const v=lib.versions.find(x=>x.id===id)
  const t=lib.templates.find(x=>x.id===v?.templateId)
  return t&&v?t.name+' · 第 '+v.revision+' 版 (#'+id+')':'标准版本 #'+id
}

export function entries(lib:Library,version?:Line|Revision):Entry[]{
  if(!version)return []
  if('points' in version)return version.points.map(p=>({
    key:p.pointId,title:placeName(lib,p.pointId),text:standardName(lib,p.templateVersionId)
  }))
  return version.items.map(c=>({key:c.key,title:c.name+' · '+c.category,
    text:c.standard+' · 异常至少 '+c.minAbnormalPhotos+' 张照片 · '+c.key}))
}

// Use stable item keys or point IDs so a reorder is distinct from a replacement.
export function changes(before:Entry[],after:Entry[]){
  const rows:string[]=[]
  for(const [i,item] of after.entries()){
    const j=before.findIndex(old=>old.key===item.key)
    if(j===-1){rows.push('新增 · '+item.title);continue}
    const old=before[j]
    if(j!==i)rows.push(item.title+' · 第 '+(j+1)+' 项 → 第 '+(i+1)+' 项')
    if(old.title!==item.title||old.text!==item.text)
      rows.push('修改 · '+old.title+' / '+old.text+' → '+item.title+' / '+item.text)
  }
  for(const old of before)if(!after.some(x=>x.key===old.key))rows.push('移除 · '+old.title)
  return rows
}
