<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef,watch} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {Calendar,Refresh,Plus,ArrowLeft} from '@element-plus/icons-vue'
import {api,request,type Area,type User,type Task} from './api'
import PlanEditor from './PlanEditor.vue'
import StopAction from './StopAction.vue'
import {all,conflicts,DAY,dates,describe,iso,mutation,period,problem,starts,today,
  type Catalog,type FullPlan,type Place,type Plan,type Receipt,type Route,type Slot,type Standard} from './planning'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string];view:[task?:Task]}>()
const can=(p:string)=>props.user.permissions.includes('campus:plan:'+p)
const areas=shallowRef<Area[]>([])
const areaNames=computed(()=>new Map(areas.value.map(a=>[a.id,a.name])))
const catalog=shallowRef<Catalog>()
const pointNames=shallowRef<Record<string,string>>({})
const plans=ref<Plan[]>([]),selected=ref<FullPlan>()
const routeName=ref('')
const owner=ref(''),area=ref(''),from=ref(''),to=ref('')
const error=ref(''),notice=ref('')
const busy=ref(false),editing=ref<'new'|'edit'>(),working=ref(false)
const editor=ref<InstanceType<typeof PlanEditor>>()
const stop=ref<InstanceType<typeof StopAction>>()
function cancel(){return !working.value&&(!editor.value||editor.value.cancel())&&(!stop.value||stop.value.cancel())}
defineExpose({cancel})
const preparing=ref<'new'|'edit'>()
const preview=ref<Slot[]>(),receipt=ref<Task[]>([])
const life=new AbortController()
let reading:AbortController|undefined
const send=mutation()
const names={draft:'草稿',active:'执行中',paused:'已暂停'}
const state={pending:'待巡检',in_progress:'进行中',completed:'已完成',cancelled:'已取消'}
const visible=computed(()=>plans.value.filter(p=>!area.value||p.areaId===area.value))
const days=computed(()=>selected.value?starts(selected.value.schedule,from.value,to.value):[])
const fail=(e:unknown)=>{error.value=problem(e,m=>emit('expired',m))}
const label=(id:string)=>areaNames.value.get(id)||'#'+id
const point=(id:string)=>pointNames.value[id]||'点位 #'+id
const bounds=computed(()=>selected.value?dates(selected.value.schedule):['',''])
watch([from,to],()=>{preview.value=undefined;receipt.value=[]})
async function select(id?:string){
  reading?.abort()
  const controller=reading=new AbortController()
  const {signal}=controller
  selected.value=undefined
  pointNames.value={}
  routeName.value=owner.value=''
  preview.value=undefined
  error.value=''
  if(!id)return
  busy.value=true
  try{
    const data=await request<{plan:FullPlan;ownerName?:string;routeName?:string;pointNames:Record<string,string>}>(
      '/plans/'+id+'?withLabels=true',{signal})
    if(signal.aborted)return
    const plan=data.plan
    routeName.value=data.routeName||'巡检路线'
    pointNames.value=data.pointNames
    selected.value=plan
    owner.value=data.ownerName||'已无巡检授权 · #'+plan.ownerId
    const [start,end]=dates(plan.schedule)
    from.value=start<today()&&today()<=end?today():start
    to.value=iso(Math.min(Date.parse(end),Date.parse(from.value)+30*DAY))
  }catch(e){if(!signal.aborted)fail(e)}
  finally{if(!signal.aborted)busy.value=false}
}
async function load(id?:string){
  busy.value=true
  error.value=''
  receipt.value=[]
  selected.value=undefined
  const {signal}=life
  try{
    const [regions,items]=await Promise.all([api.areas(signal),all<Plan>('/plans',signal)])
    if(signal.aborted)return
    areas.value=regions
    plans.value=items
    await select(id||visible.value[0]?.id)
    if(id)document.querySelector('.plan-list [aria-pressed=true]')?.scrollIntoView({block:'nearest'})
  }catch(e){
    if(!signal.aborted){
      areas.value=[]
      plans.value=[]
      fail(e)
    }
  }finally{busy.value=false}
}
async function openEditor(mode:'new'|'edit'){
  if(busy.value||!cancel())return
  preparing.value=mode
  working.value=true
  preview.value=undefined
  error.value=notice.value=''
  const controller=new AbortController()
  const signal=AbortSignal.any([life.signal,controller.signal])
  try{
    const [routes,points,standards]=await Promise.all([
      all<Route>('/routes',signal),all<Place>('/points',signal),all<Standard>('/templates',signal)])
    if(signal.aborted)return
    catalog.value={areas:areas.value,routes,points,standards}
    editing.value=mode
  }catch(e){
    if(!signal.aborted){
      controller.abort()
      fail(e)
    }
  }finally{preparing.value=undefined;working.value=false}
}
function closeEditor(){
  editing.value=undefined
  catalog.value=undefined
}
function choose(id?:string){
  receipt.value=[]
  notice.value=''
  void select(id)
}
function filterArea(event:Event){
  const field=event.target as HTMLSelectElement
  if(!cancel()){field.value=area.value;return}
  area.value=field.value
  choose(visible.value[0]?.id)
}
function refresh(){
  if(!cancel())return
  notice.value=''
  void load(selected.value?.id)
}
function created(id:string){
  if(editing.value==='new')area.value=''
  closeEditor()
  notice.value='草稿 #'+id+' 已保存，请核对日期后发布'
  void load(id)
}
async function check(){
  const plan=selected.value
  if(!plan||!days.value.length||working.value)return
  working.value=true
  error.value=notice.value=''
  receipt.value=[]
  try{
    const rows=await request<Slot[]>('/plans/'+plan.id+'/overlaps?from='+from.value+'&to='+to.value,{signal:life.signal})
    preview.value=conflicts(plan,days.value,rows)
  }catch(e){if(!life.signal.aborted)fail(e)}
  finally{working.value=false}
}
async function publish(){
  const plan=selected.value
  if(!plan||!preview.value||!days.value.length||working.value)return
  error.value=''
  working.value=true
  try{
    const result=await send<Receipt>('/plans/'+plan.id+'/publish',{from:from.value,to:to.value,version:plan.version},life.signal)
    plan.version=result.version
    plan.status='active'
    const row=plans.value.find(p=>p.id===plan.id)
    if(row){row.version=result.version;row.status='active'}
    preview.value=undefined
    notice.value='发布已确认，任务编号 '+result.taskIds.map(n=>'#'+n).join('、')
    const tasks=await all<Task>('/tasks?from='+from.value+'&to='+to.value+'&areaId='+plan.areaId,life.signal)
    receipt.value=tasks.filter(t=>result.taskIds.includes(t.id)).sort((a,b)=>a.serviceDate.localeCompare(b.serviceDate))
    if(receipt.value.length!==result.taskIds.length)error.value='部分任务暂不可见，请在班次列表核对'
  }catch(e){if(!life.signal.aborted)fail(e)}
  finally{working.value=false}
}
function resumed(){
  notice.value='计划已恢复，已取消班次保持原状'
  void load(selected.value?.id)
}
function paused(){
  notice.value='计划已暂停，已生成的班次继续保留'
  void load(selected.value?.id)
}
onMounted(()=>load())
onUnmounted(()=>{life.abort();reading?.abort()})
</script>

<template>
<main class="shell planning">
  <div class="titlebar">
    <div><h1>巡检计划</h1><p class="scope"><ElIcon aria-hidden="true"><Calendar/></ElIcon>按北京时间的班次开始日排班</p></div>
    <div v-if="!editing" class="actions">
      <ElButton :icon="ArrowLeft" :disabled="working" @click="cancel()&&emit('view')">返回班次</ElButton>
      <ElButton :icon="Refresh" :disabled="working||busy" @click="refresh">刷新</ElButton>
      <ElButton :icon="Plus" v-if="can('create')" :disabled="working||busy||!areas.length" :loading="preparing==='new'" type="primary" @click="openEditor('new')">新建计划</ElButton>
    </div>
  </div>
  <PlanEditor ref="editor" v-if="editing && catalog" :catalog="catalog" :draft="editing==='edit'?selected:undefined" :route-name="routeName"
    @created="created" @close="closeEditor" @expired="emit('expired',$event)"/>
  <template v-else>
    <p v-if="notice" class="result" role="status">{{notice}}</p>
    <p v-if="error" class="error" role="alert">{{error}}</p>
    <div class="plans-body">
      <section class="panel plan-list" aria-label="计划列表">
        <label>计划区域<select :value="area" :disabled="working||busy" @change="filterArea">
          <option value="">全部授权区域</option>
          <option v-for="a in areas" :value="a.id" :key="a.id">{{a.name}}</option>
        </select></label>
        <p v-if="!busy&&!visible.length" class="notice">该范围暂无计划</p>
        <button v-for="p in visible" :key="p.id" :disabled="working||busy" :aria-pressed="p.id===selected?.id" @click="cancel()&&choose(p.id)">
          <span class="badge" :class="p.status">{{names[p.status]}}</span>
          <b>{{p.shiftKey}}</b><small>{{label(p.areaId)}} · #{{p.id}}</small>
          <small>{{period(p)}} · {{p.pointCount}} 个点位</small>
        </button>
      </section>
      <section class="panel plan-info" aria-label="计划详情">
        <p v-if="busy" class="notice">正在读取计划…</p>
        <template v-else-if="selected">
          <div class="plan-heading">
            <h2>{{selected.shiftKey}} · #{{selected.id}}</h2>
            <span class="badge" :class="selected.status">{{names[selected.status]}}</span>
          </div>
          <dl class="plan-summary">
            <div><dt>巡检区域</dt><dd>{{label(selected.areaId)}}</dd></div>
            <div><dt>巡检员</dt><dd>{{owner}}</dd></div>
            <div><dt>执行时段</dt><dd>{{period(selected)}}</dd></div>
          </dl>
          <p>{{describe(selected.schedule)}}</p>
          <h3>{{selected.routeId?routeName+' · v'+selected.routeVersion:'指定点位'}}</h3>
          <ol><li v-for="p in selected.points" :key="p.seq">{{point(p.pointId)}} · 模板版本 #{{p.templateVersionId}}</li></ol>
          <ElButton v-if="selected.status==='draft'&&can('create')" :disabled="working" :loading="preparing==='edit'" @click="openEditor('edit')">编辑草稿</ElButton>
          <section v-if="selected.status!=='paused'&&can('publish')" class="publish">
            <h3>{{selected.status==='draft'?'发布计划':'补发班次'}}</h3>
            <div class="fields" v-if="selected.schedule.type==='weekly'">
              <label>发布起始日<input type="date" v-model="from" :min="bounds[0]" :max="bounds[1]" :disabled="working"></label>
              <label>发布截止日<input type="date" v-model="to" :min="from" :max="bounds[1]" :disabled="working"></label>
            </div>
            <p v-if="!days.length" class="error">选择有效期内含执行日的区间，最多 31 天</p>
            <template v-else>
              <details class="publish-days" :open="days.length<=4">
                <summary>匹配 {{days.length}} 个开始日</summary>
                <div><time v-for="day in days" :key="day" :datetime="day">{{day}}</time></div>
              </details>
              <template v-if="preview">
                <p v-if="preview.length" class="error" role="alert">负责人已有重叠班次 {{preview.map(t=>'#'+t.id).join('、')}}，请核对后决定是否继续。</p>
                <p>已有班次将沿用原编号，已取消班次不会恢复。发布后计划启用，有效期内按日自动补发。</p>
                <div class="publish-actions">
                  <ElButton :disabled="working" @click="preview=undefined">返回修改</ElButton>
                  <ElButton type="primary" :loading="working" :disabled="stop?.editing" @click="publish">确认发布</ElButton>
                </div>
              </template>
              <ElButton v-else type="primary" :disabled="working||stop?.editing" :loading="working&&!preparing&&!stop?.editing" @click="check">核对发布</ElButton>
            </template>
          </section>
          <div v-if="receipt.length" class="actions">
            <ElButton v-for="t in receipt" :key="t.id" @click="cancel()&&emit('view',t)">{{t.serviceDate}} · {{state[t.status]}} #{{t.id}}</ElButton>
          </div>
          <StopAction ref="stop" v-if="can('publish')&&selected.status==='paused'" :key="'resume:'+selected.id+':'+selected.version" :id="selected.id"
            :version="selected.version" kind="resume" :ended="bounds[1]<today()" :disabled="working" @done="resumed" @busy="working=$event" @expired="emit('expired',$event)"/>
          <StopAction ref="stop" v-if="can('pause')&&selected.status==='active'" :key="selected.id+':'+selected.version" :id="selected.id"
            :version="selected.version" kind="plan" :disabled="working" @done="paused" @busy="working=$event" @expired="emit('expired',$event)"/>
        </template>
        <p v-else class="notice">选择一份计划查看点位与发布状态</p>
      </section>
    </div>
  </template>
</main>
</template>
