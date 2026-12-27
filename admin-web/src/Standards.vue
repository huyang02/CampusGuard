<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {ElButton,ElInput} from 'element-plus'
import {Refresh,Search,Plus} from '@element-plus/icons-vue'
import {api,type User} from './api'
import {all,problem,type Route,type Place} from './planning'
import {areaName,entries,changes,type Definition,type Reference,type Revision,type Line,type Library,type Mode} from './standards'
import VersionEditor from './VersionEditor.vue'
import './standards.css'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const can=(key:string)=>props.user.permissions.includes('campus:'+key)
const lib=ref<Library>({areas:[],templates:[],places:[],routes:[],versions:[]})
const routes=ref(false),busy=ref(false),error=ref(''),notice=ref('')
const search=ref(''),term=ref(''),selected=ref<Definition|Route>()
const history=ref<Array<Revision|Line>>([])
const choice=ref(0),compare=ref(0)
const mode=ref<Mode>(),editor=ref<InstanceType<typeof VersionEditor>>()
const canPublish=computed(()=>can(routes.value?'route:publish':'standard:publish'))
const current=computed(()=>history.value.find(v=>v.revision===choice.value))
const previous=computed(()=>history.value.find(v=>v.revision===compare.value))
const route=computed(()=>selected.value&&'status' in selected.value?selected.value:undefined)
const rows=computed(()=>entries(lib.value,current.value))
const diff=computed(()=>{
  const changeset=changes(entries(lib.value,previous.value),rows.value)
  const old=previous.value,now=current.value
  if(old&&now&&'name' in old&&'name' in now&&old.name!==now.name)changeset.unshift('路线名称 · '+old.name+' → '+now.name)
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
  void load(id,message)
}
let controller=new AbortController()
function reset(){
  controller.abort()
  controller=new AbortController()
  history.value=[]
  selected.value=undefined
  choice.value=compare.value=0
  notice.value=error.value=''
  busy.value=true
  return controller.signal
}
async function read(id?:string){
  const row=list.value.find(v=>v.id===id)||list.value[0]
  if(!row)return
  const signal=controller.signal
  const path=(routes.value?'/routes/':'/templates/')+row.id+'/versions'
  const data=await all<Line|Revision>(path,signal)
  if(signal.aborted)return
  selected.value=row
  history.value=data
  choice.value=data[0]?.revision||0
}
async function load(id?:string,message='',reload=true){
  const signal=reset()
  notice.value=message
  try{
    if(reload){
      const [areas,templates,paths,places,versions]=await Promise.all([
        api.areas(signal),all<Definition>('/templates',signal),all<Route>('/routes',signal),
        all<Place>('/points',signal),all<Reference>('/template-versions',signal)])
      if(signal.aborted)return
      lib.value={areas,templates,routes:paths,places,versions}
    }
    await read(id)
  }catch(e){
    if(!signal.aborted){
      if(reload)lib.value={areas:[],templates:[],places:[],routes:[],versions:[]}
      error.value=problem(e,m=>emit('expired',m))
    }
  }finally{if(!signal.aborted)busy.value=false}
}
function tab(isRoute:boolean){
  routes.value=isRoute
  term.value=search.value=''
  void load(undefined,'',false)
}
onMounted(()=>load())
onUnmounted(()=>controller.abort())
</script>

<template>
<main class="shell standards">
  <div class="titlebar">
    <div><h1>标准与路线</h1><p>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <div v-if="!mode" class="actions">
      <ElButton :icon="Refresh" :disabled="busy" @click="load(selected?.id)">刷新</ElButton>
      <ElButton v-if="canPublish" type="primary" :icon="Plus" :disabled="busy||!lib.areas.length"
        @click="edit(routes?'route':'template')">{{routes?'新建路线':'新建模板'}}</ElButton>
    </div>
  </div>
  <VersionEditor v-if="mode" ref="editor" :mode="mode" :lib="lib"
    :base="mode==='template'||mode==='route'&&!routeEdit?undefined:selected"
    :source="mode==='check'||mode==='route'&&routeEdit?history[0]:undefined"
    @close="mode=undefined" @saved="saved" @expired="m=>emit('expired',m)"/>
  <template v-else>
    <div class="bar panel">
      <nav>
        <button :disabled="busy" :aria-pressed="!routes" @click="tab(false)">检查标准</button>
        <button :disabled="busy" :aria-pressed="routes" @click="tab(true)">巡检路线</button>
      </nav>
      <form class="actions" @submit.prevent="term=search;load(undefined,'',false)">
        <ElInput v-model="search" :disabled="busy" placeholder="名称或所属区域" :prefix-icon="Search" clearable @clear="term='';load(undefined,'',false)"/>
        <ElButton native-type="submit" :disabled="busy">查询</ElButton>
      </form>
    </div>
    <p v-if="notice" class="result" role="status">{{notice}}</p>
    <p v-if="error" class="error" role="alert">{{error}}</p>
    <div class="columns">
      <section class="panel definitions">
        <div class="bar"><h2>{{routes?'路线目录':'模板目录'}}</h2><span>共 {{list.length}} 条</span></div>
        <p v-if="!list.length" class="tip">{{busy?'读取中…':'当前范围暂无记录'}}</p>
        <button :disabled="busy" v-for="item in list" :key="item.id" :aria-pressed="item.id===selected?.id" @click="load(item.id,'',false)">
          <span class="badge" :class="{completed:['已启用','已发布'].includes(state(item))}">{{state(item)}}</span>
          <b>{{item.name}}</b>
          <small>{{areaName(lib,item.areaId)}} · #{{item.id}}</small>
        </button>
      </section>
      <section class="panel version-info">
        <p v-if="busy">正在读取版本…</p>
        <template v-else-if="selected">
          <small>{{areaName(lib,selected.areaId)}} · {{state(selected)}}</small>
          <h2>{{selected.name}}</h2>
          <div v-if="current" class="actions">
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
            <p v-for="(line,i) in diff" :key="i">{{line}}</p>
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
            <ElButton v-if="route&&can('route:retire')" @click="edit('retire')">停用路线</ElButton>
          </div>
        </template>
        <p v-else>选择记录后查看版本和内容。</p>
      </section>
    </div>
  </template>
</main>
</template>
