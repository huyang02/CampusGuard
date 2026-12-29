<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,shallowRef} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowLeft,ArrowRight,ArrowUp,ArrowDown,Calendar,Document,Location,Search,User,Lock,Clock,Tickets,MessageBox} from '@element-plus/icons-vue'
import {HttpError,request,type Page} from './api'
import PeriodTabs from './PeriodTabs.vue'
import './audit.css'

const emit=defineEmits<{expired:[message:string]}>()
const kinds={order:'工单',report:'上报',task:'班次',binding:'绑定申请',person:'人员授权',plan:'计划',
  point:'点位',area:'区域',route:'路线',template:'检查模板'}
type Kind=keyof typeof kinds
type Entry={id:string;kind:Kind;objectId:string;code?:string;actorId?:string;taskPointId?:string
  at:string;action:string;before?:string;after?:string}
type Filters={kind:Kind|'';number:string;from:string;to:string}
const names:Record<string,string>={
  create:'创建工单',assign:'派单',link:'关联工单',approve:'复查通过',return:'退回整改',merge:'合并工单',void:'工单作废',
  accept:'受理建单',reject:'驳回上报',withdraw:'撤回上报',transfer:'转派工单',publish:'发布班次',block:'登记受阻',
  makeup:'安排补巡',missed:'记录漏巡',cancel:'取消班次',verify:'扫码核验',inspect:'提交实查',
  reviewBinding:'审核绑定',createPerson:'新建人员档案',grantPerson:'调整岗位与辖区',acceptTransfer:'接收跨区移交',disablePerson:'停用人员',createPlan:'新建计划',editPlan:'编辑草稿',publishPlan:'发布计划',pausePlan:'暂停计划',resumePlan:'恢复计划',
  createPoint:'新增点位',renamePoint:'点位改名',locatePoint:'更新点位定位',enablePoint:'启用点位',
  disablePoint:'停用点位',reissuePoint:'换发点位码',createArea:'新建区域',renameArea:'区域改名',
  createRoute:'新建路线',reviseRoute:'修订路线',retireRoute:'停用路线',createTemplate:'创建模板',publishTemplate:'发布模板版本'
}
const states:Record<string,string>={
  unassigned:'待派单',assigned:'整改中',review:'待复查',closed:'已关闭',void:'已作废',
  pending:'待处理',linked:'已关联',withdrawn:'已撤回',rejected:'已驳回',approved:'已通过',verified:'已核验',inspected:'已实查'
}
function action(e:Entry){
  if(e.action==='submit')return e.kind==='report'?'提交上报':'提交整改'
  if(e.action==='transfer'&&e.kind==='task')return '交接点位'
  if(e.action==='link'&&e.kind==='order')return '关联上报'
  if(e.action==='merge'&&e.kind==='order')return e.after==='void'?'并入其他工单':'接收合并'
  return Object.hasOwn(names,e.action)?names[e.action]:'业务变更'
}
function state(e:Entry,value?:string){
  if(!value)return '已记录'
  if(e.kind==='person')return value+' 项授权'
  return Object.hasOwn(states,value)?states[value]:'已记录'
}
const icon=(k:Kind)=>k==='task'||k==='plan'?Calendar:k==='binding'||k==='person'?User:
  k==='point'||k==='area'||k==='route'?Location:k==='order'?Tickets:k==='report'?MessageBox:Document
const stamp=(at:string)=>new Date(Date.parse(at)+28800000).toISOString().slice(0,19).replace('T',' ')
const subject=(e:Entry)=>kinds[e.kind]+' '+(e.code||'#'+e.objectId)
const actor=(e:Entry)=>e.actorId?'账号 #'+e.actorId:'系统自动'
const defaults:Filters={kind:'',number:'',from:'',to:''}
const form=ref({...defaults}),applied=ref({...defaults})
type DisplayEntry=Entry & {stamp:string}
const entries=shallowRef<DisplayEntry[]>([]),chosen=shallowRef<DisplayEntry>()
const retry=shallowRef<()=>void>()
const asOf=ref(''),page=ref(1),size=8,total=ref(0)
const cutoffLabel=computed(()=>asOf.value?stamp(asOf.value):'')
const position=computed(()=>chosen.value?entries.value.indexOf(chosen.value):-1)
const pages=computed(()=>Math.ceil(total.value/size))
const busy=ref(false),error=ref(''),details=ref<HTMLElement>(),list=ref<HTMLElement>()
const previous=shallowRef<{filter:Filters;asOf:string;page:number;id:string}>()
let ctrl=new AbortController()
onUnmounted(()=>ctrl.abort())
function search(reset=false){
  previous.value=undefined
  if(reset)form.value={...defaults}
  void load({...form.value,number:form.value.number.trim()},1)
}
function preset(from:string,to:string){
  form.value={...form.value,from,to}
  search()
}
function related(entry:Entry){
  if(busy.value)return
  previous.value={filter:applied.value,asOf:asOf.value,page:page.value,id:entry.id}
  void load({...defaults,kind:entry.kind,number:entry.objectId},1,asOf.value)
  list.value?.scrollIntoView({block:'start'})
}
function restore(){
  const old=previous.value
  if(!old||busy.value)return
  previous.value=undefined
  void load(old.filter,old.page,old.asOf,old.id)
}
function select(entry:DisplayEntry){
  chosen.value=entry
  if(window.matchMedia('(max-width: 850px)').matches){
    details.value?.focus({preventScroll:true})
    details.value?.scrollIntoView({block:'start'})
  }
}
async function navigate(index:number,focus=false){
  const entry=entries.value[index]
  if(!entry||busy.value)return
  chosen.value=entry
  if(focus){
    await nextTick()
    if(chosen.value===entry)focusRow()
  }
}
function focusRow(){
  list.value?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
}
async function load(filter:Filters,n:number,cut='',id='',paging=false):Promise<void>{
  ctrl.abort()
  ctrl=new AbortController()
  const {signal}=ctrl
  form.value={...filter}
  if(!paging){
    applied.value=filter
    entries.value=[]
    total.value=0
    chosen.value=undefined
    page.value=n
    asOf.value=cut
  }
  error.value=''
  retry.value=undefined
  busy.value=true
  try{
    if(filter.from&&filter.to&&filter.from>filter.to){error.value='结束日期不能早于开始日期';return}
    const params=new URLSearchParams({page:String(n),size:String(size)})
    for(const [key,value] of Object.entries(filter))if(value)params.set(key,value)
    if(cut)params.set('asOf',cut)
    const data=await request<Page<Entry>&{asOf:string}>('/audit?'+params,{signal})
    if(signal.aborted)return
    if(data.page!==n||(cut&&Date.parse(data.asOf)!==Date.parse(cut)))throw Error()
    if(!data.items.length&&n>1&&data.total<=(n-1)*size)
      return load(filter,Math.max(1,Math.ceil(data.total/size)),data.asOf,id,paging)
    if(data.items.length!==Math.min(size,data.total-(n-1)*size))throw Error()
    const rows=data.items.map(e=>({...e,stamp:stamp(e.at)}))
    entries.value=rows
    page.value=n
    total.value=data.total
    asOf.value=data.asOf
    chosen.value=rows.find(e=>e.id===id)||rows[0]
    if(id){await nextTick();if(!signal.aborted)focusRow()}
  }catch(e){
    if(signal.aborted)return
    if(e instanceof HttpError&&[401,403].includes(e.status)){
      previous.value=chosen.value=undefined
      entries.value=[]
      total.value=0
      emit('expired',e.message)
      return
    }
    error.value=e instanceof HttpError?e.message:'无法读取操作记录，请重试'
    retry.value=()=>load(filter,n,cut,id,paging)
  }finally{if(!signal.aborted)busy.value=false}
}
function turn(n:number){
  if(!busy.value)void load(applied.value,n,asOf.value,'',true)
}
onMounted(()=>search())
</script>

<template>
<main class="shell audit">
  <div class="titlebar">
    <div>
      <div class="audit-title"><h1>操作记录</h1><span class="audit-lock"><ElIcon aria-hidden="true"><Lock/></ElIcon>只读</span></div>
      <p>已提交的业务变更 · 北京时间</p>
    </div>
    <PeriodTabs :from="form.from" :to="form.to" @choose="preset"/>
  </div>
  <form class="audit-filter" @submit.prevent="search()">
    <label>对象类型<select v-model="form.kind">
      <option value="">全部对象</option>
      <option v-for="(label,k) in kinds" :key="k" :value="k">{{label}}</option>
    </select></label>
    <label class="audit-number">对象编号<input v-model="form.number" type="search" maxlength="64" placeholder="内部编号或完整工单号"/></label>
    <div class="audit-dates">
      <label>开始日期<input v-model="form.from" type="date"/></label>
      <label>结束日期<input v-model="form.to" type="date"/></label>
    </div>
    <div class="audit-tools"><ElButton text @click="search(true)">重置</ElButton>
      <ElButton native-type="submit" type="primary" :icon="Search" :loading="busy">查询</ElButton></div>
  </form>
  <div class="audit-grid">
    <section ref="list" class="panel audit-list" aria-label="操作列表" :aria-busy="busy">
      <div class="bar">
        <h2>{{applied.kind?kinds[applied.kind]:'全部操作'}}{{applied.number?' · '+applied.number:''}}
          <span v-if="!busy&&!error">{{total}} 条</span></h2>
        <ElButton v-if="previous" text :icon="ArrowLeft" :disabled="busy" @click="restore">返回原列表</ElButton>
        <small v-else-if="asOf&&!error"><ElIcon aria-hidden="true"><Clock/></ElIcon>截至 {{cutoffLabel}}</small>
      </div>
      <div v-if="error" class="notice" role="alert"><p class="error">{{error}}</p>
        <ElButton v-if="retry" text @click="retry()">重试</ElButton></div>
      <div v-if="busy&&!entries.length" class="notice">正在读取记录…</div>
      <div v-else-if="!error&&!entries.length" class="notice">当前条件下没有可查看的操作记录</div>
      <template v-if="entries.length">
        <button v-for="(e,index) in entries" :key="e.id" v-memo="[e,chosen?.id===e.id]" class="audit-row"
          :data-kind="e.kind" :aria-pressed="chosen?.id===e.id" @click="select(e)"
          @keydown.up.prevent="navigate(index-1,true)" @keydown.down.prevent="navigate(index+1,true)"
          @keydown.home.prevent="navigate(0,true)" @keydown.end.prevent="navigate(entries.length-1,true)">
          <ElIcon class="audit-icon" aria-hidden="true"><component :is="icon(e.kind)"/></ElIcon>
          <span class="audit-what"><b>{{action(e)}}</b><small>{{subject(e)}}</small></span>
          <span class="audit-who" :class="{automatic:!e.actorId}">{{actor(e)}}</span>
          <time :datetime="e.at">{{e.stamp.slice(0,10)}}<small>{{e.stamp.slice(11)}}</small></time>
          <ElIcon><ArrowRight/></ElIcon>
        </button>
        <div v-if="pages>1" class="bar audit-pager">
          <ElButton :icon="ArrowLeft" :disabled="busy||page===1" @click="turn(page-1)">上一页</ElButton>
          <span>{{page}} / {{pages}}</span>
          <ElButton :disabled="busy||page===pages" @click="turn(page+1)">下一页<ElIcon><ArrowRight/></ElIcon></ElButton>
        </div>
      </template>
    </section>
    <section v-if="chosen" ref="details" class="panel audit-detail" tabindex="-1">
      <div class="audit-heading">
        <h2>记录详情</h2>
        <div class="audit-step" role="group" aria-label="本页记录">
          <span>{{position+1}} / {{entries.length}}</span>
          <ElButton :icon="ArrowUp" aria-label="上一条记录" :disabled="busy||position<=0" @click="navigate(position-1)"/>
          <ElButton :icon="ArrowDown" aria-label="下一条记录" :disabled="busy||position+1>=entries.length" @click="navigate(position+1)"/>
        </div>
      </div>
      <ElButton class="audit-back" text @click="focusRow">返回选中行</ElButton>
      <div :key="chosen.id" class="audit-info">
        <div class="audit-result" :data-kind="chosen.kind">
          <b>{{action(chosen)}}</b>
          <div class="state-change">
            <template v-if="chosen.before"><span>{{state(chosen,chosen.before)}}</span><ElIcon><ArrowRight/></ElIcon></template>
            <strong>{{state(chosen,chosen.after)}}</strong>
          </div>
        </div>
        <dl>
          <dt>操作对象</dt><dd>{{subject(chosen)}}</dd>
          <template v-if="chosen.code"><dt>工单编号</dt><dd>#{{chosen.objectId}}</dd></template>
          <template v-if="chosen.taskPointId"><dt>任务点位</dt><dd>#{{chosen.taskPointId}}</dd></template>
          <dt>操作人</dt><dd>{{actor(chosen)}}</dd>
          <dt>操作时间</dt><dd>{{chosen.stamp}}</dd>
          <dt>记录编号</dt><dd>{{chosen.id}}</dd>
        </dl>
        <ElButton v-if="!previous" type="primary" :disabled="busy" @click="related(chosen)">查看该对象的全部记录<ElIcon><ArrowRight/></ElIcon></ElButton>
        <ElButton v-else :disabled="busy" @click="restore">返回原查询</ElButton>
      </div>
    </section>
  </div>
</main>
</template>
