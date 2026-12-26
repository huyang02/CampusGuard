<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
import {ElButton,ElIcon,ElSelect,ElOption,ElPagination,ElDatePicker,ElEmpty} from 'element-plus'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/pagination/style/css'
import 'element-plus/es/components/date-picker/style/css'
import 'element-plus/es/components/empty/style/css'
import {ArrowLeft,ArrowRight,Refresh,Calendar,Location} from '@element-plus/icons-vue'
import {api,HttpError,type Area,type Task,type Detail,type User} from './api'

import StopAction from './StopAction.vue'
import {all,DAY,iso,today} from './planning'
const props=defineProps<{user:User;target?:Task}>()
const canPlan=props.user.permissions.includes('campus:plan:read')
const canCancel=props.user.permissions.includes('campus:task:cancel')
let initialTarget=props.target
const emit=defineEmits<{expired:[message:string];plans:[]}>()
const anchor=ref(initialTarget?.serviceDate||today())
const monday=computed(()=>{
  const date=Date.parse(anchor.value)
  return date-((new Date(date).getUTCDay()+6)%7)*DAY
})
const range=computed(()=>[iso(monday.value),iso(monday.value+6*DAY)])
const time=(s:string)=>new Date(Date.parse(s)+8*3600000).toISOString().slice(11,16)
function period(t:Task){
  const next=iso(Date.parse(t.dueAt)+8*3600000)!==t.serviceDate
  return time(t.startAt)+' – '+(next?'次日 ':'')+time(t.dueAt)
}
const states={pending:'待巡检',in_progress:'进行中',completed:'已完成',cancelled:'已取消'}
const points={pending:'待巡检',inspected:'已实查',verified:'已核验',blocked:'有阻碍',makeup:'待补巡'}
const status=ref(''),area=ref(''),page=ref(1),total=ref(0)
const areas=ref<Area[]>([])
const rows=ref<Task[]>([])
const current=ref(initialTarget?.id||'')
const detail=ref<Detail>()
const error=ref(''),detailError=ref('')
const busy=ref(false),opening=ref(false)
const size=10
let listing:AbortController|undefined
let reading:AbortController|undefined

function failure(e:unknown){
  if(e instanceof HttpError && e.status===401) emit('expired',e.message)
  return e instanceof HttpError?e.message:'请求未完成，请检查网络后重试'
}
async function open(id:string,move=false){
  reading?.abort()
  const controller=reading=new AbortController()
  current.value=id
  opening.value=true
  detail.value=undefined
  detailError.value=''
  if(move && matchMedia('(max-width:960px)').matches) document.querySelector<HTMLElement>('aside')?.focus()
  try {
    const result=await api.detail(id,controller.signal)
    if(!controller.signal.aborted) detail.value=result
  }catch(e){
    if(!controller.signal.aborted) detailError.value=failure(e)
  }finally{
    if(!controller.signal.aborted) opening.value=false
  }
}
async function load(reset=false){
  if(reset) page.value=1
  listing?.abort()
  reading?.abort()
  const controller=listing=new AbortController()
  const keep=current.value
  rows.value=[]
  total.value=0
  current.value=''
  detail.value=undefined
  detailError.value=error.value=''
  opening.value=false
  busy.value=true
  const [from,to]=range.value
  const query=new URLSearchParams({from,to,page:String(page.value),size:String(size)})
  if(area.value)query.set('areaId',area.value)
  if(status.value==='late') query.set('overdue','true')
  else if(status.value)query.set('status',status.value)
  try{
    let found:Task[]|undefined
    if(initialTarget){
      const wanted=initialTarget.id
      initialTarget=undefined
      const week=await all<Task>('/tasks?from='+from+'&to='+to,controller.signal)
      if(controller.signal.aborted)return
      const index=week.findIndex(t=>t.id===wanted)
      page.value=index<0?1:Math.floor(index/size)+1
      found=week
    }
    const [result,choices]=await Promise.all([
      found?{total:found.length,items:found.slice((page.value-1)*size,page.value*size)}:api.tasks(query,controller.signal),
      api.areas(controller.signal)
    ])
    if(controller.signal.aborted)return
    areas.value=choices
    if(!result.items.length && page.value>1){void load(true);return}
    total.value=result.total
    rows.value=result.items
    const initial=rows.value.find(t=>t.id===keep)??rows.value.find(t=>t.status==='in_progress')??rows.value[0]
    if(initial)void open(initial.id)
  }catch(e){
    if(!controller.signal.aborted){
      areas.value=[]
      error.value=failure(e)
    }
  }finally{
    if(!controller.signal.aborted)busy.value=false
  }
}

function back(){document.querySelector<HTMLElement>('.task.selected')?.focus()}
function move(n:number){anchor.value=iso(monday.value+n*7*DAY)}
function paginate(n:number){ page.value=n;void load() }
watch([monday,area,status],()=>load(true))
function resume(){if(!document.hidden&&!document.querySelector('.stop-action form'))void load()}
onMounted(()=>{
  void load()
  document.addEventListener('visibilitychange',resume)
})
onUnmounted(()=>{
  document.removeEventListener('visibilitychange',resume)
  listing?.abort()
  reading?.abort()
})
</script>

<template>
<main class="shell">
  <div class="titlebar">
    <div><h1>巡检班次</h1>
      <p class="scope"><ElIcon><Location/></ElIcon>{{user.grants.map(g=>g.areaName).join('、')}}{{canPlan?' · 排班管理':canCancel?'':' · 只读'}}</p>
    </div>
    <div class="actions">
      <ElButton :icon="Refresh" @click="load()" :loading="busy">刷新</ElButton>
      <ElButton v-if="canPlan" type="primary" @click="emit('plans')">巡检计划</ElButton>
    </div>
  </div>
  <section class="panel controls" aria-label="筛选班次">
    <div class="week">
      <ElButton :icon="ArrowLeft" aria-label="上一周" @click="move(-1)"/>
      <ElDatePicker v-model="anchor" type="date" :clearable="false" value-format="YYYY-MM-DD"
        :format="'YYYY 年 MM 月 DD 日'" aria-label="定位到日期" :editable="false" :prefix-icon="Calendar"/>
      <ElButton :icon="ArrowRight" aria-label="下一周" @click="move(1)"/>
      <ElButton @click="anchor=today()">本周</ElButton>
    </div>
    <ElSelect v-model="area" aria-label="班次所属区域" placeholder="全部授权区域" filterable>
      <ElOption label="全部授权区域" value=""/>
      <ElOption v-for="a in areas" :key="a.id" :label="a.name" :value="a.id">
        {{a.name}} <small v-if="a.parentId"> · {{areas.find(p=>p.id===a.parentId)?.name}}</small>
      </ElOption>
    </ElSelect>
    <ElSelect v-model="status" aria-label="执行状态" placeholder="全部状态">
      <ElOption label="全部状态" value=""/>
      <ElOption v-for="(name,k) in states" :key="k" :label="name" :value="k"/>
      <ElOption label="逾期未完成" value="late"/>
    </ElSelect>
  </section>
  <div class="workspace">
    <section class="panel list" aria-label="班次列表">
      <div class="bar"><h2>{{range[0]}} 至 {{range[1]}}</h2><span v-if="!busy && !error">共 {{total}} 班</span></div>
      <p v-if="busy" class="notice">正在读取班次…</p>
      <div v-else-if="error" class="notice" role="alert">{{error}} <ElButton @click="load()">重试</ElButton></div>
      <ElEmpty v-else-if="!rows.length" description="当前条件下没有班次" :image-size="70"/>
      <template v-else>
        <button v-for="task in rows" class="task" :class="{selected:task.id===current}" :key="task.id"
          :aria-pressed="task.id===current" @click="open(task.id,true)">
          <span><b>{{task.serviceDate.slice(5).replace('-','/')}}</b><small>{{period(task)}}</small></span>
          <span><b>{{task.buildingNames.join('、')||task.areaName}}</b>
            <small>{{task.routeName||task.shiftKey}} · #{{task.id}}</small></span>
          <span class="count">{{task.status==='cancelled'?'—':task.checked+' / '+task.total}}<small>辖区实查</small></span>
          <span class="badge" :class="task.overdue?'late':task.status">{{task.overdue?'已逾期':states[task.status]}}</span>
        </button>
        <ElPagination v-if="total>size" layout="prev, pager, next" :pager-count="5" :total="total"
          :page-size="size" :current-page="page" @current-change="paginate"/>
      </template>
    </section>
    <aside class="panel" tabindex="-1" aria-label="班次详情">
      <ElButton v-if="current" class="back" text @click="back">返回班次</ElButton>
      <div v-if="opening" class="notice">正在读取点位…</div>
      <div v-else-if="detailError" class="notice" role="alert">{{detailError}} <ElButton @click="open(current)">重试</ElButton></div>
      <template v-else-if="detail">
        <div class="bar"><span>班次详情 · #{{detail.id}}</span><b>{{states[detail.status]}}{{detail.overdue?' · 已逾期':''}}</b></div>
        <h2>{{detail.routeName || detail.areaName}}</h2>
        <p>{{detail.serviceDate}}　{{period(detail)}}</p>
        <div v-if="detail.status!=='cancelled'" class="progress">
          <div>辖区实查 <strong>{{detail.checked}} / {{detail.total}}</strong></div>
          <progress v-if="detail.total" :max="detail.total" :value="detail.checked" aria-label="实查进度"></progress>
        </div>
        <h3>点位与检查标准</h3>
        <details v-for="p in detail.points" :key="p.id">
          <summary><b>{{p.seq}}. {{p.name}}</b>
            <span :class="{error:p.abnormal}">{{p.abnormal?'发现异常':points[p.status]}}</span>
            <small>{{[p.buildingName,p.floorName,p.assigneeName].filter(Boolean).join(' · ')}}</small>
          </summary>
          <p v-if="p.changeReason">调度说明　{{p.changeReason}}</p>
          <p v-if="p.distance!=null">到场距离　{{p.distance}} 米</p>
          <p v-for="item in p.items" :key="item.key"><b>{{item.name}}</b>　{{item.standard}}</p>
        </details>
        <StopAction v-if="canCancel && !detail.checked && ['pending','in_progress'].includes(detail.status)"
          :id="detail.id" :key="detail.id" kind="task" :version="detail.version"
          @done="load()" @expired="emit('expired',$event)"/>
      </template>
      <p v-else class="notice">选择班次查看巡检点位</p>
    </aside>
  </div>
</main>
</template>
