<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef} from 'vue'
import {ElButton,ElInput,ElIcon} from 'element-plus'
import {Refresh,Search,Plus,Location} from '@element-plus/icons-vue'
import {HttpError,type Area,type User} from './api'
import {all,problem,type Route} from './planning'
import {areaNames,areaName,placeName,standardName,entries,changes,type Definition,type Labels,type HistoryPage,type Revision,type Line,type Library,type Mode} from './standards'
import VersionEditor from './VersionEditor.vue'
import './standards.css'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const can=(key:string)=>props.user.permissions.includes('campus:'+key)
const empty=():Library=>({areas:[],names:new Map(),templates:[],routes:[]})
const lib=shallowRef(empty())
const labels=shallowRef<Labels>({places:new Map(),standards:new Map()})
const loadingList=ref(false),pending=ref('')
const routes=ref(false),busy=ref(false),error=ref(''),notice=ref('')
const search=ref(''),term=ref(''),selected=ref<Definition|Route>()
const history=shallowRef<Array<Revision|Line>>([])
const choice=ref(0),compare=ref(0)
const mode=ref<Mode>(),editor=ref<InstanceType<typeof VersionEditor>>()
const canPublish=computed(()=>can(routes.value?'route:publish':'standard:publish'))
const current=computed(()=>history.value.find(v=>v.revision===choice.value))
const previous=computed(()=>history.value.find(v=>v.revision===compare.value))
const route=computed(()=>selected.value&&'status' in selected.value?selected.value:undefined)
const rows=computed(()=>entries(labels.value,current.value))
const diff=computed(()=>{
  const changeset=changes(entries(labels.value,previous.value),rows.value)
  const old=previous.value,now=current.value
  if(old&&now&&'name' in old&&'name' in now&&old.name!==now.name)changeset.unshift({kind:'修改',text:'路线名称 · '+old.name+' → '+now.name})
  return changeset
})
const list=computed(()=>{
  const allRows=routes.value?lib.value.routes:lib.value.templates
  const q=term.value.trim().toLowerCase()
  return allRows.filter(x=>!q||(x.name+' '+areaName(lib.value,x.areaId)+' #'+x.id).toLowerCase().includes(q))
})
function state(item:Definition|Route){
  if('status' in item)return item.status==='retired'?'已停用':'已启用'
  return item.latestVersionId?'已发布':'待发布'
}
function cancel(){return !editor.value||editor.value.cancel()}
defineExpose({cancel})
const routeEdit=ref(false)
function edit(key:Mode,revise=false){
  routeEdit.value=revise
  notice.value=error.value=''
  mode.value=key
}
function saved(id:string,message:string){
  term.value=search.value=''
  mode.value=undefined
  lib.value=empty()
  notice.value=message
  void load(id,true)
}
let controller=new AbortController()
const retry=ref<{id?:string;reload:boolean}>()
function clearDetail(){
  selected.value=undefined
  choice.value=compare.value=0
  history.value=[]
  labels.value={places:new Map(),standards:new Map()}
}
async function readHistory(row:Definition|Route,signal:AbortSignal){
  const names:Labels={places:new Map(),standards:new Map()}
  const data='status' in row?
    await all<Line,HistoryPage>('/routes/'+row.id+'/versions?withLabels=true',signal,page=>{
      for(const [id,p] of Object.entries(page.pointLabels))names.places.set(id,placeName(lib.value,p))
      for(const [id,v] of Object.entries(page.standardLabels))names.standards.set(id,standardName(id,v.name,v.revision))
    }):await all<Revision>('/templates/'+row.id+'/versions',signal)
  if(signal.aborted)return
  if('status' in row&&!data.length)throw new Error('路线版本不可用，请刷新目录')
  labels.value=names
  selected.value=row
  history.value=data
  choice.value=data[0]?.revision||0
}
async function load(id?:string,reload=false){
  if(!reload&&id&&(id===pending.value||id===selected.value?.id))return
  controller.abort()
  const read=controller=new AbortController()
  const {signal}=read
  clearDetail()
  busy.value=true
  loadingList.value=reload
  retry.value=undefined
  error.value=pending.value=''
  try{
    if(reload){
      const [areas,templates,paths]=await Promise.all([
        all<Area>('/areas',signal),
        routes.value?[]:all<Definition>('/templates',signal),
        routes.value?all<Route>('/routes',signal):[]])
      if(signal.aborted)return
      lib.value={areas,templates,routes:paths,names:areaNames(areas)}
      loadingList.value=false
    }
    const row=id?list.value.find(v=>v.id===id):list.value[0]
    if(!row){
      if(id)throw new Error('当前目录中未找到这条记录，请刷新核对')
      return
    }
    pending.value=row.id
    await readHistory(row,signal)
  }catch(e){
    if(signal.aborted)return
    read.abort()
    if(e instanceof HttpError&&(e.status===401||e.status===403))lib.value=empty()
    else retry.value={id:pending.value||id,reload:loadingList.value||!pending.value}
    error.value=problem(e,m=>emit('expired',m))
  }finally{
    if(controller===read){
      pending.value=''
      busy.value=loadingList.value=false
    }
  }
}
function filter(){
  term.value=search.value
  notice.value=''
  void load(list.value[0]?.id)
}
function tab(isRoute:boolean){
  if(routes.value===isRoute)return
  routes.value=isRoute
  notice.value=term.value=search.value=''
  lib.value=empty()
  void load(undefined,true)
}
onMounted(()=>load(undefined,true))
onUnmounted(()=>controller.abort())
</script>

<template>
<main class="shell standards">
  <div class="titlebar">
    <div><h1>标准与路线</h1><p v-if="user.grants.length" class="scope"><ElIcon aria-hidden="true"><Location/></ElIcon>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <div v-if="!mode" class="actions">
      <ElButton :icon="Refresh" :disabled="busy" @click="notice='';load(selected?.id,true)">刷新</ElButton>
      <ElButton v-if="canPublish" type="primary" :icon="Plus" :disabled="busy||!lib.areas.length"
        @click="edit(routes?'route':'template')">{{routes?'新建路线':'新建模板'}}</ElButton>
    </div>
  </div>
  <VersionEditor v-if="mode" ref="editor" :mode="mode" :lib="lib" :labels="labels"
    :base="mode==='template'||mode==='route'&&!routeEdit?undefined:selected"
    :source="mode==='check'||mode==='route'&&routeEdit?history[0]:undefined"
    @close="mode=undefined" @saved="saved" @expired="m=>emit('expired',m)"/>
  <template v-else>
    <div class="bar library-tools">
      <nav aria-label="标准与路线目录">
        <button :aria-pressed="!routes" @click="tab(false)">检查标准</button>
        <button :aria-pressed="routes" @click="tab(true)">巡检路线</button>
      </nav>
      <form class="actions" @submit.prevent="filter">
        <ElInput v-model="search" :disabled="loadingList||!lib.areas.length" aria-label="名称或所属区域" placeholder="名称或所属区域" :prefix-icon="Search" clearable @clear="search='';filter()"/>
        <ElButton native-type="submit" :disabled="loadingList||!lib.areas.length">查询</ElButton>
      </form>
    </div>
    <p v-if="notice" class="result" role="status">{{notice}}</p>
    <p v-if="error" class="error" role="alert">{{error}}
      <ElButton v-if="retry" text @click="load(retry.id,retry.reload)">重试读取</ElButton>
    </p>
    <div class="columns">
      <section class="panel definitions">
        <div class="bar"><h2>{{routes?'路线目录':'模板目录'}}</h2><span>共 {{list.length}} 条</span></div>
        <p v-if="!list.length&&!error" class="tip">{{busy?'读取中…':'当前范围暂无记录'}}</p>
        <button :disabled="loadingList" v-for="item in list" :key="item.id" :aria-pressed="item.id===(pending||selected?.id)" @click="notice='';load(item.id)">
          <span class="badge" :class="{completed:['已启用','已发布'].includes(state(item))}">{{state(item)}}</span>
          <b>{{item.name}}</b>
          <small>{{areaName(lib,item.areaId)}} · #{{item.id}}</small>
        </button>
      </section>
      <section class="panel version-info">
        <p v-if="busy">正在读取版本…</p>
        <template v-else-if="selected">
          <div class="version-heading">
            <div><h2>{{selected.name}}</h2><small>{{areaName(lib,selected.areaId)}} · #{{selected.id}}</small></div>
            <span class="badge" :class="{completed:['已启用','已发布'].includes(state(selected))}">{{state(selected)}}</span>
          </div>
          <div v-if="current" class="actions revisions">
            <label>查看版本<select v-model="choice" @change="compare=0">
              <option v-for="v in history" :key="v.id" :value="v.revision">第 {{v.revision}} 版{{history[0]===v?'（最新）':''}}</option>
            </select></label>
            <label v-if="history.length>1">对比基准<select v-model="compare">
              <option :value="0">不对比</option>
              <option v-for="v in history.filter(h=>h.revision!==choice)" :key="v.id" :value="v.revision">第 {{v.revision}} 版</option>
            </select></label>
          </div>
          <div v-if="previous" class="difference">
            <b>第 {{compare}} 版 → 第 {{choice}} 版</b>
            <p v-if="!diff.length">内容相同</p>
            <p v-for="(line,i) in diff" :key="i"><span :data-kind="line.kind">{{line.kind}}</span>{{line.text}}</p>
          </div>
          <template v-if="current">
            <h3>{{'name' in current?current.name+' · '+rows.length+' 站':'检查项 · '+rows.length+' 项'}}</h3>
            <ol><li v-for="entry in rows" :key="entry.key"><b>{{entry.title}}</b><p>{{entry.text}}</p></li></ol>
          </template>
          <p v-else>尚未发布检查项，该模板暂不能用于排班。</p>
          <p v-if="route?.status==='retired'">已停止用于新建计划，历史版本仍可查看。</p>
          <p v-else-if="current&&current!==history[0]">历史版本只读，切换到最新版可继续编辑。</p>
          <div v-else class="actions">
            <ElButton v-if="canPublish" type="primary" @click="edit(routes?'route':'check',routes)">{{current?'基于当前版修改':'编写首版'}}</ElButton>
            <ElButton v-if="route&&can('route:retire')" type="danger" text @click="edit('retire')">停用路线</ElButton>
          </div>
        </template>
        <p v-else>选择记录后查看版本和内容。</p>
      </section>
    </div>
  </template>
</main>
</template>
