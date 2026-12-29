<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,shallowRef,watch} from 'vue'
import {ElButton,ElIcon,ElSelect,ElOption,ElPagination,ElDatePicker,ElEmpty} from 'element-plus'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/pagination/style/css'
import 'element-plus/es/components/date-picker/style/css'
import 'element-plus/es/components/empty/style/css'
import {ArrowLeft,ArrowRight,Refresh,Calendar,Location} from '@element-plus/icons-vue'
import {api,HttpError,type Area,type Task,type Detail,type User} from './api'

import StopAction from './StopAction.vue'
import {DAY,iso,today} from './planning'
import WeekBoard from './WeekBoard.vue'
import {labels,period,place,readSelection,readWeek,saveSelection,startOfWeek,states,tone,type WeekTask} from './week'
const props=defineProps<{user:User;target?:Task}>()
const canPlan=props.user.permissions.includes('campus:plan:read')
const canCancel=props.user.permissions.includes('campus:task:cancel')
const emit=defineEmits<{expired:[message:string];plans:[]}>()
const stop=ref<InstanceType<typeof StopAction>>()
function cancel(){return !stop.value||stop.value.cancel()}
defineExpose({cancel})
const initial=props.target?{week:props.target.serviceDate,task:props.target.id,area:'',status:'',view:'week'}:readSelection()
const view=ref(initial.view)
const anchor=ref(initial.week||today())
const monday=computed(()=>startOfWeek(anchor.value))
const range=computed(()=>[iso(monday.value),iso(monday.value+6*DAY)])
const points={pending:'待巡检',inspected:'已实查',verified:'已核验',blocked:'有阻碍',makeup:'待补巡'}
const status=ref(initial.status),area=ref(initial.area),page=ref(1)
// These snapshots are replaced as a whole on reload.
const areas=shallowRef<Area[]>([])
const areaNames=computed(()=>new Map(areas.value.map(a=>[a.id,a.name])))
const rows=shallowRef<WeekTask[]>([])
const current=ref(initial.task)
const pageRows=computed(()=>rows.value.slice((page.value-1)*size,page.value*size))
const summary=computed(()=>{
  const counts={completed:0,in_progress:0,late:0,pending:0,cancelled:0}
  for(const task of rows.value)counts[tone(task)]++
  return counts
})
const activeCount=computed(()=>rows.value.length-summary.value.cancelled)
const nextStop=computed(()=>detail.value?.points.find(p=>p.status!=='inspected'))
function remember(){
  saveSelection({week:range.value[0],area:area.value,status:status.value,task:current.value,view:view.value})
}
function switchView(mode:string){
  if(mode===view.value)return
  view.value=mode
  page.value=Math.max(1,Math.floor(rows.value.findIndex(t=>t.id===current.value)/size)+1)
  remember()
}
const detail=shallowRef<Detail>()
const error=ref(''),detailError=ref('')
const busy=ref(false),opening=ref(false)
const size=10
let listing:AbortController|undefined
let reading:AbortController|undefined

function failure(e:unknown){
  if(e instanceof HttpError && e.status===401) emit('expired',e.message)
  return e instanceof HttpError?e.message:'请求未完成，请检查网络后重试'
}
async function focusPanel(signal:AbortSignal){
  if(!matchMedia(view.value==='week'?'(max-width:1220px)':'(max-width:960px)').matches)return
  await nextTick()
  if(signal.aborted)return
  const panel=document.querySelector<HTMLElement>('.schedule aside')
  panel?.focus({preventScroll:true})
  panel?.scrollIntoView({block:'start'})
}
async function open(id:string,move=false){
  if(move&&stop.value?.editing&&current.value===id&&reading){
    await focusPanel(reading.signal)
    return
  }
  if(move&&!cancel())return
  if(opening.value&&current.value===id&&reading){
    if(move)await focusPanel(reading.signal)
    return
  }
  reading?.abort()
  const controller=reading=new AbortController()
  current.value=id
  opening.value=true
  detail.value=undefined
  detailError.value=''
  remember()
  try {
    if(move)await focusPanel(controller.signal)
    if(controller.signal.aborted)return
    const result=await api.detail(id,controller.signal)
    if(!controller.signal.aborted) detail.value=result
  }catch(e){
    if(!controller.signal.aborted){
      if(e instanceof HttpError&&[401,403,404].includes(e.status)){
        rows.value=[]
        current.value=''
        areas.value=[]
        error.value=failure(e)
        remember()
      }else detailError.value=failure(e)
    }
  }finally{
    if(!controller.signal.aborted) opening.value=false
  }
}
let wanted=initial.task
async function load(){
  listing?.abort()
  reading?.abort()
  const controller=listing=new AbortController()
  if(current.value)wanted=current.value
  rows.value=[]
  page.value=1
  current.value=''
  detail.value=undefined
  detailError.value=error.value=''
  opening.value=false
  busy.value=true
  const [from,to]=range.value
  const query=new URLSearchParams({from,to})
  if(area.value)query.set('areaId',area.value)
  if(status.value==='late')query.set('overdue','true')
  else if(status.value)query.set('status',status.value)
  try{
    const [week,choices]=await Promise.all([readWeek(query,controller.signal),api.areas(controller.signal)])
    if(controller.signal.aborted)return
    areas.value=choices
    rows.value=week
    const now=Date.now()
    const active=week.filter(t=>t.status!=='cancelled')
    const selected=week.find(t=>t.id===wanted)??active.find(t=>t.status==='in_progress')??
      active.find(t=>t.overdue)??active.find(t=>t.startMs>=now)??active.at(-1)??week[0]
    wanted=''
    if(selected){
      page.value=Math.floor(week.indexOf(selected)/size)+1
      void open(selected.id)
    }else remember()
  }catch(e){
    if(!controller.signal.aborted){
      // Stop the other paginated read if either half of the week failed.
      controller.abort()
      if(e instanceof HttpError&&[401,403].includes(e.status)){
        areas.value=[]
        area.value=''
        wanted=''
      }
      error.value=failure(e)
      remember()
    }
  }finally{
    if(listing===controller)busy.value=false
  }
}
function back(){document.querySelector<HTMLElement>('.schedule .list .selected')?.focus()}
function locate(date:string){
  if(startOfWeek(date)===monday.value||cancel())anchor.value=date
}
function move(n:number){locate(iso(monday.value+n*7*DAY))}
function filter(key:'area'|'status',value:string){
  const field=key==='area'?area:status
  if(field.value===value||!cancel())return
  field.value=value
  void load()
}
function paginate(n:number){
  if(n===page.value||!cancel())return
  page.value=n
  const first=pageRows.value[0]
  if(first&&!pageRows.value.some(t=>t.id===current.value))void open(first.id)
}
watch(monday,()=>load())
function resume(){if(!document.hidden&&!error.value&&!stop.value?.editing)void load()}
onMounted(()=>{
  void load()
  document.addEventListener('visibilitychange',resume)
})
onUnmounted(()=>{
  saveSelection({})
  document.removeEventListener('visibilitychange',resume)
  listing?.abort()
  reading?.abort()
})
</script>

<template>
<main class="shell schedule" :class="{calendar:view==='week'}">
  <div class="titlebar">
    <div><h1>巡检班次</h1>
      <p class="scope"><ElIcon><Location/></ElIcon>{{user.grants.map(g=>g.areaName).join('、')}}{{canPlan?' · 排班管理':canCancel?'':' · 只读'}}</p>
    </div>
    <div class="actions">
      <ElButton :icon="Refresh" @click="cancel()&&load()" :loading="busy">刷新</ElButton>
      <ElButton v-if="canPlan" :icon="Calendar" type="primary" @click="cancel()&&emit('plans')">巡检计划</ElButton>
    </div>
  </div>
  <section class="controls" aria-label="筛选班次">
    <div class="week">
      <ElButton :icon="ArrowLeft" aria-label="上一周" @click="move(-1)"/>
      <ElDatePicker :model-value="anchor" @update:model-value="locate" type="date" :clearable="false" value-format="YYYY-MM-DD"
        :format="'YYYY 年 MM 月 DD 日'" aria-label="定位到日期" :editable="false" :prefix-icon="Calendar"/>
      <ElButton :icon="ArrowRight" aria-label="下一周" @click="move(1)"/>
      <ElButton @click="locate(today())">本周</ElButton>
    </div>
    <div class="view-switch" role="group" aria-label="班次视图">
      <button :aria-pressed="view==='week'" @click="switchView('week')">周历</button>
      <button :aria-pressed="view==='list'" @click="switchView('list')">列表</button>
    </div>
    <ElSelect :model-value="area" @update:model-value="filter('area',$event)" aria-label="班次所属区域" placeholder="全部授权区域" filterable>
      <ElOption label="全部授权区域" value=""/>
      <ElOption v-for="a in areas" :key="a.id" :label="a.name" :value="a.id">
        {{a.name}} <small v-if="a.parentId"> · {{areaNames.get(a.parentId)}}</small>
      </ElOption>
    </ElSelect>
    <ElSelect :model-value="status" @update:model-value="filter('status',$event)" aria-label="执行状态" placeholder="全部状态">
      <ElOption label="全部状态" value=""/>
      <ElOption v-for="(name,k) in states" :key="k" :label="name" :value="k"/>
      <ElOption label="逾期未完成" value="late"/>
    </ElSelect>
  </section>
  <div class="workspace">
    <section class="panel list" :aria-label="view==='week'?'班次周历':'班次列表'" :aria-busy="busy">
      <div class="bar week-heading">
        <h2>{{range[0]}} 至 {{range[1]}}</h2>
        <div v-if="!busy&&!error" class="week-counts">
          <span>共 {{rows.length}} 班</span><span v-if="summary.cancelled">有效 {{activeCount}} 班</span>
          <span v-for="(n,k) in summary" :key="k" v-show="n>0" :class="'sum-'+k"><i/>{{labels[k]}} {{n}}</span>
        </div>
      </div>
      <p v-if="busy" class="notice">正在读取班次…</p>
      <div v-else-if="error" class="notice" role="alert">整周数据未齐，{{error}} <ElButton @click="load()">重试</ElButton></div>
      <ElEmpty v-else-if="!rows.length" description="当前条件下没有班次" :image-size="70"/>
      <WeekBoard v-else-if="view==='week'" :tasks="rows" :monday="monday" :selected="current" @choose="open($event,true)"/>
      <template v-else>
        <button v-for="task in pageRows" class="task" :class="{selected:task.id===current}" :key="task.id"
          :aria-pressed="task.id===current" @click="open(task.id,true)">
          <span><b>{{task.serviceDate.slice(5).replace('-','/')}}</b><small>{{task.hours}}</small></span>
          <span><b>{{place(task)}}</b>
            <small>{{task.routeName||task.shiftKey}} · #{{task.id}}<template v-if="task.assigneeNames?.length"> · {{task.assigneeNames.join('、')}}</template></small></span>
          <span class="count">{{task.status==='cancelled'||!task.total?'—':task.checked+' / '+task.total}}<small>辖区实查</small></span>
          <span class="badge" :class="tone(task)">{{labels[tone(task)]}}</span>
        </button>
        <ElPagination v-if="rows.length>size" layout="prev, pager, next" :pager-count="5" :total="rows.length"
          :page-size="size" :current-page="page" @current-change="paginate"/>
      </template>
    </section>
    <aside class="panel" tabindex="-1" aria-label="班次详情">
      <ElButton v-if="current" class="back" text @click="back">返回班次</ElButton>
      <div v-if="opening" class="notice">正在读取点位…</div>
      <div v-else-if="detailError" class="notice" role="alert">{{detailError}} <ElButton @click="open(current)">重试</ElButton></div>
      <div v-else-if="detail" :key="detail.id" class="task-detail">
        <div class="detail-summary">
        <div class="bar"><span>班次详情 · #{{detail.id}}</span><b class="badge" :class="tone(detail)">{{states[detail.status]}}{{detail.overdue?' · 已逾期':''}}</b></div>
        <h2>{{detail.routeName || place(detail)}}</h2>
        <p v-if="detail.routeName">{{place(detail)}}</p>
        <p class="period"><ElIcon aria-hidden="true"><Calendar/></ElIcon>{{detail.serviceDate}}　{{period(detail)}}</p>
        <div v-if="detail.status!=='cancelled'" class="progress">
          <div>辖区实查 <strong>{{detail.total?detail.checked+' / '+detail.total:'—'}}</strong></div>
          <progress v-if="detail.total" :max="detail.total" :value="detail.checked" aria-label="实查进度"></progress>
          <small v-if="nextStop">首个未查点　{{nextStop.name}}<template v-if="nextStop.assigneeName"> · {{nextStop.assigneeName}}</template></small>
        </div>
        </div>
        <div class="itinerary">
        <h3>点位与检查标准</h3>
        <details v-for="p in detail.points" :key="p.id" :class="{inspected:p.status==='inspected',abnormal:p.abnormal}">
          <summary>
            <span class="sequence">{{p.seq}}</span>
            <b>{{p.name}}</b>
            <span class="stop-state" :class="{error:p.abnormal}">{{p.abnormal?'发现异常':points[p.status]}}</span>
            <small>{{[p.buildingName,p.floorName,p.assigneeName].filter(Boolean).join(' · ')}}</small>
          </summary>
          <p v-if="p.changeReason">调度说明　{{p.changeReason}}</p>
          <p v-if="p.distance!=null">到场距离　{{p.distance}} 米</p>
          <p v-for="item in p.items" :key="item.key"><b>{{item.name}}</b>　{{item.standard}}</p>
        </details>
        </div>
        <StopAction ref="stop" v-if="canCancel && !detail.checked && ['pending','in_progress'].includes(detail.status)"
          :id="detail.id" :key="detail.id" kind="task" :version="detail.version"
          @done="load()" @expired="emit('expired',$event)"/>
      </div>
      <p v-else class="notice">选择班次查看巡检点位</p>
    </aside>
  </div>
</main>
</template>

<style scoped>
.schedule{width:94%;max-width:1660px;--mint:#e3f3ed;--teal:#086553}
.schedule h1{font-size:28px}
.schedule .scope{font-size:13px;margin:3px 0 0;overflow-wrap:anywhere}
.scope .el-icon{flex-shrink:0}
.schedule .titlebar,.actions,.week-counts,.week-counts span,.view-switch{display:flex;align-items:center;flex-wrap:wrap}
.schedule .actions{gap:8px}
.actions .el-button+.el-button{margin-left:0}
.view-switch{padding:4px;background:#e7e9ed;border-radius:14px}
.view-switch button{cursor:pointer;border:0;border-radius:10px;background:transparent;color:#535d6b;font:inherit;font-weight:500;padding:6px 16px;transition:background .18s,color .18s}
.view-switch button:hover{background:#ffffff7d}
.view-switch [aria-pressed=true]{background:white;color:#192126;font-weight:600;box-shadow:0 1px 4px #23334016}
.week-counts{font-size:13px;gap:6px 14px}
.week-counts span{gap:5px;white-space:nowrap}
.week-counts i{width:7px;height:7px;border-radius:50%;background:currentColor}
.week-counts .sum-in_progress{color:#2259ac}
.week-counts .sum-late{color:#97450c}
.week-counts .sum-completed{color:#126b53}
.week-counts .sum-cancelled{color:#747985}
.calendar .workspace{grid-template-columns:minmax(0,1fr) clamp(304px,24vw,380px);gap:20px}
.schedule aside{position:sticky;top:12px;scroll-margin-top:12px}
.schedule .list,.schedule .task-detail{animation:reveal .18s ease-out}
@keyframes reveal{from{opacity:0}to{opacity:1}}
.schedule .task:focus-visible{outline:3px solid #3875cf;outline-offset:-4px}
@media(max-width:1220px){
  .calendar .workspace{grid-template-columns:minmax(0,1fr)}
  .calendar aside .back{display:inline-flex;margin-bottom:10px}
}
@media(min-width:841px) and (max-width:1220px){
  .calendar .task-detail{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:0 28px}
  .itinerary{grid-column:2;grid-row:1/3}
  .itinerary h3{margin-top:0}
}
@media(max-width:940px){
  .week{width:100%}
  .controls .el-select{flex:1}
}
@media(max-width:620px){
  .schedule .titlebar{gap:8px}
  .schedule h1{font-size:25px}
  .schedule .scope{font-size:13px}
  .view-switch{flex:1 0 100%;order:1}
  .view-switch button{flex:1}
  .schedule .controls .el-select{min-width:0}
  .week-heading h2{font-size:16px}
  .week-counts{font-size:12px;gap:6px 10px}
  .calendar .workspace{gap:12px}
}
.schedule .titlebar>div{min-width:0}
.schedule .controls{padding:0;gap:10px;margin:24px 0 16px}
.schedule .controls .el-button,.schedule .actions .el-button{height:37px;border-radius:11px}
.schedule .week{gap:5px}
.schedule .week .el-button{padding-inline:12px;margin:0}
.schedule .controls :deep(.el-input__wrapper),.schedule .controls :deep(.el-select__wrapper){min-height:37px;border-radius:11px}
.week-heading{padding:19px 22px}
.week-heading h2{font-size:17px}
.schedule .task.selected{background:#edf7f3;box-shadow:inset 3px 0 var(--teal)}
.schedule .task:last-child{border-radius:0 0 18px 18px}
.schedule .badge{font-weight:550;white-space:nowrap}
.detail-summary .bar{font-size:13px;margin-bottom:12px}
.detail-summary h2{font-size:21px;line-height:1.4;margin-bottom:5px}
.period{display:flex;align-items:center;gap:6px;margin-top:6px;font-size:13px}
.progress{background:#f3f7f6;padding:14px 16px}
.progress strong{color:var(--teal);font-size:16px}
.progress progress{display:block;appearance:none;border:none;border-radius:8px;overflow:hidden;height:6px;margin:11px 0;background:#dfe8e5}
.progress progress::-webkit-progress-bar{background:#dfe8e5}
.progress progress::-webkit-progress-value{background:var(--teal);border-radius:8px}
.itinerary h3{font-size:16px;margin-bottom:12px}
.itinerary details{border:0;padding:0}
.itinerary details+details{border-top:1px solid #edf0f2}
.itinerary summary{list-style:none;display:grid;grid-template-columns:29px minmax(0,1fr) auto 9px;gap:1px 9px;align-items:center;padding:14px 0}
.itinerary summary::-webkit-details-marker{display:none}
.itinerary summary::after{content:"";grid-area:1/4/3/5;width:6px;height:6px;border:solid #7d8895;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg);transition:transform .16s}
.itinerary details[open] summary::after{transform:rotate(45deg)}
.itinerary summary:hover b{color:var(--teal)}
.itinerary summary span{margin:0;float:none}
.itinerary .sequence{grid-row:1/3;border-radius:50%;display:grid;place-items:center;aspect-ratio:1;background:#f0f2f5;color:#526070;font-weight:600}
.itinerary .stop-state{font-size:12px;color:var(--sub)}
.itinerary .inspected .sequence{background:var(--mint);color:var(--teal)}
.itinerary .inspected .stop-state{color:var(--teal)}
.itinerary .abnormal .sequence{background:#ffefe9;color:#aa371d}
.itinerary .stop-state.error{color:#aa371d}
.itinerary summary small{grid-column:2/4;margin:0}
.itinerary details p{margin:0 0 9px 38px}
.itinerary details p:last-child{margin-bottom:16px}
@media(max-width:1000px){
  .schedule .controls .el-select{width:160px}
}
@media(max-width:620px){
  .schedule .controls{margin:14px 0}
  .schedule .week{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:5px}
  .schedule .week .el-button{padding-inline:9px}
  .schedule .week :deep(.el-date-editor.el-input){min-width:0;width:100%;--el-font-size-base:13px}
  .schedule .week :deep(.el-input__wrapper){padding:0 6px}
  .schedule .week :deep(.el-input__prefix-inner .el-input__icon){margin-right:3px}
  .schedule .controls .el-select{width:auto;flex:1 1 0}
  .schedule .week-heading{padding:15px}
  .schedule aside{padding:16px}
}
</style>
