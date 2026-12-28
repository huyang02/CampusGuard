<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,shallowRef} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowRight,ArrowLeft,Refresh,Location,Calendar,Document,Download} from '@element-plus/icons-vue'
import {api,request,response,HttpError,type Area,type Page,type User} from './api'
import './statistics.css'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const labels={
  dueTasks:'到期班次',completedTasks:'已完成班次',onTimeTasks:'按期完成班次',
  missedPoints:'漏巡点位',outstandingPoints:'尚未补巡',
  validOrders:'有效工单',closedOrders:'已关闭工单',overdueOrders:'逾期未结',unassignedOrders:'尚未派单'
}
type Metric=keyof typeof labels
type Snapshot=Record<Metric,number>&{asOf:string}
type Row={entity:'task'|'taskPoint'|'order';id:string;label:string;taskId?:string}
const groups=[
  {name:'巡检',keys:['dueTasks','completedTasks','onTimeTasks','missedPoints','outstandingPoints']},
  {name:'工单',keys:['validOrders','closedOrders','overdueOrders','unassignedOrders']}
] as const
const rates=[
  {name:'任务完成率',key:'completedTasks',base:'dueTasks',color:'#08796d'},
  {name:'按期完成率',key:'onTimeTasks',base:'dueTasks',color:'#3568b7'},
  {name:'工单关闭率',key:'closedOrders',base:'validOrders',color:'#7356ae'}
] as const
const notes:Record<Metric,string>={
  dueTasks:'按班次开始日统计，排除已取消和未到期的班次。',
  completedTasks:'到期班次中，截至统计时点已完成的班次，含逾期完成。',
  onTimeTasks:'到期班次中，在截止时间前或准时完成的班次。',
  missedPoints:'班次到期时未实查的点位，含后来已补巡的记录。',
  outstandingPoints:'漏巡点位中，截至统计时点仍未完成补巡的记录。',
  validOrders:'按工单创建日统计，排除统计时点已作废或被合并的工单。',
  closedOrders:'有效工单中，截至统计时点已复查关闭的工单。',
  overdueOrders:'已派单、超过整改期限且仍未关闭的工单。',
  unassignedOrders:'截至统计时点仍未派单的有效工单。'
}
const entity={task:'班次',taskPoint:'任务点位',order:'工单'}
const beijing=(ms:number)=>new Date(ms+28800000).toISOString()
const day=(n:number)=>beijing(Date.now()-(n-1)*86400000).slice(0,10)
const from=ref(day(7)),to=ref(day(1)),area=ref(props.user.grants[0]?.areaId||'')
const areas=shallowRef<Area[]>([])
const options=computed(()=>{
  const names=new Map(areas.value.map(x=>[x.id,x.name]))
  return areas.value.map(x=>({id:x.id,title:(x.parentId&&names.has(x.parentId)?names.get(x.parentId)+' · ':'')+x.name}))
})
const scope=computed(()=>options.value.find(x=>x.id===area.value)?.title)
const snapshot=shallowRef<Snapshot>(),metric=ref<Metric>('dueTasks'),rows=shallowRef<Row[]>([])
const summary=computed(()=>rates.map(item=>{
  const n=snapshot.value?.[item.key]??0,d=snapshot.value?.[item.base]??0
  return {...item,n,d,percent:d?(100*n/d).toFixed(1)+'%':'—',ticks:d?Math.round(48*n/d):0}
}))
const page=ref(1),size=6
const pages=computed(()=>Math.max(1,Math.ceil((snapshot.value?.[metric.value]||0)/size)))
const busy=ref(false),error=ref(''),changed=ref(false)
const canExport=props.user.permissions.includes('campus:statistics:export')
const exporting=ref(false),exportError=ref(''),downloaded=ref('')
const list=ref<HTMLElement>(),records=ref<HTMLElement>()
// Changing the reporting range invalidates both the detail and the download.
// Paging within the same snapshot must not interrupt its export.
let scopeRead=new AbortController(),reading:AbortController|undefined
function cancel(){
  scopeRead.abort()
  reading?.abort()
  reading=undefined
  exporting.value=busy.value=false
  exportError.value=downloaded.value=''
  rows.value=[]
}
onUnmounted(cancel)
function stale(message:string){
  cancel()
  changed.value=true
  error.value=message
}
function failure(e:unknown){
  if(e instanceof HttpError&&[401,403].includes(e.status)){
    cancel()
    snapshot.value=undefined
    areas.value=[]
    emit('expired',e.message)
  }else error.value=e instanceof HttpError?e.message:'暂时无法读取统计，请重试'
}
function range(){return new URLSearchParams({from:from.value,to:to.value,areaId:area.value})}
function preset(days:number){
  const start=day(days),end=day(1)
  if(from.value===start&&to.value===end&&!error.value)return
  from.value=start
  to.value=end
  void overview()
}
async function overview(){
  cancel()
  scopeRead=new AbortController()
  const {signal}=scopeRead
  busy.value=true
  changed.value=false
  snapshot.value=undefined
  error.value=''
  try{
    if(!from.value||!to.value||from.value>to.value){
      error.value='请选择完整日期，结束日期不能早于开始日期'
      return
    }
    const summary=()=>request<Snapshot>('/statistics/overview?'+range(),{signal})
    const [data,result]=await Promise.all([
      areas.value.length?areas.value:api.areas(signal),
      area.value?summary():undefined
    ])
    if(signal.aborted)return
    areas.value=data
    if(!data.length){error.value='暂无可统计的辖区';return}
    const valid=data.some(x=>x.id===area.value)
    if(!valid)area.value=data[0].id
    const current=valid&&result?result:await summary()
    if(signal.aborted)return
    snapshot.value=current
    void detail(metric.value,1)
  }catch(e){
    if(!signal.aborted){
      scopeRead.abort()
      failure(e)
    }
  }finally{if(scopeRead.signal===signal&&!snapshot.value)busy.value=false}
}
function focusDetail(){
  if(window.matchMedia('(max-width: 760px)').matches){
    records.value?.focus({preventScroll:true})
    records.value?.scrollIntoView({block:'start'})
  }
}
async function detail(key:Metric,n:number,focus=false){
  const data=snapshot.value
  if(!data)return
  if(changed.value||(reading&&metric.value===key&&page.value===n&&!error.value)){
    if(focus)focusDetail()
    return
  }
  reading?.abort()
  reading=new AbortController()
  const {signal}=reading
  metric.value=key
  page.value=n
  busy.value=true
  error.value=''
  rows.value=[]
  const params=range()
  params.set('asOf',data.asOf)
  params.set('metric',key)
  params.set('page',String(n))
  params.set('size',String(size))
  if(focus)await nextTick()
  if(signal.aborted)return
  if(focus)focusDetail()
  try{
    const result=await request<Page<Row>>('/statistics/details?'+params,{signal})
    if(signal.aborted)return
    if(result.total!==data[key]||result.page!==n||result.items.length!==Math.min(size,result.total-(n-1)*size)){
      stale('记录已变化，请重新读取概览')
      return
    }
    rows.value=result.items
  }catch(e){if(!signal.aborted)failure(e)}
  finally{if(!signal.aborted)busy.value=false}
}
async function exportSummary(){
  if(!canExport||!snapshot.value||exporting.value||busy.value||changed.value||error.value)return
  const {asOf,...counts}=snapshot.value
  const {signal}=scopeRead
  const input={areaId:area.value,from:from.value,to:to.value,asOf,counts}
  exporting.value=true
  exportError.value=downloaded.value=''
  try{
    const {token}=await request<{token:string}>('/csrf',{signal})
    if(signal.aborted)return
    const res=await response('/statistics/export',{signal,method:'POST',body:JSON.stringify(input),
      headers:{'X-CSRF-TOKEN':token,'Content-Type':'application/json'}})
    if(signal.aborted)return
    if(res.headers.get('content-type')?.split(';')[0]!=='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      throw new Error()
    const file=await res.blob()
    if(signal.aborted)return
    if(!file.size)throw new Error()
    const link=document.createElement('a')
    link.href=URL.createObjectURL(file)
    link.download='校安巡检汇总_'+input.areaId+'_'+input.from+'_'+input.to+'.xlsx'
    document.body.append(link)
    try{link.click()}
    finally{link.remove();window.setTimeout(()=>URL.revokeObjectURL(link.href),30000)}
    downloaded.value='已发起 Excel 下载，文件仅含当前辖区的统计汇总'
  }catch(e){
    if(signal.aborted)return
    if(e instanceof HttpError&&[401,403].includes(e.status)){failure(e);return}
    if(e instanceof HttpError&&e.status===409){
      stale('统计结果已变化，请重新读取概览')
    }else exportError.value=e instanceof HttpError?e.message:'导出失败，请检查网络后重试'
  }finally{if(!signal.aborted)exporting.value=false}
}
function returnToMetrics(){
  list.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
}
onMounted(overview)
</script>

<template>
<main class="shell stats">
  <div class="titlebar">
    <div><h1>统计概览</h1>
      <p v-if="snapshot">截至 {{beijing(Date.parse(snapshot.asOf)).slice(0,19).replace('T',' ')}} · 北京时间</p>
      <p v-else>巡检与工单 · 北京时间</p>
    </div>
    <div class="stat-actions">
      <ElButton :icon="Refresh" :loading="busy" @click="overview">更新统计</ElButton>
      <ElButton v-if="canExport" :icon="Download" type="primary" :loading="exporting"
        :disabled="!snapshot||busy||changed||!!error" title="Excel 汇总，含九项计数及三项比率" @click="exportSummary">导出汇总</ElButton>
    </div>
  </div>
  <p v-if="exportError" class="error stat-message" role="alert">{{exportError}}</p>
  <p v-else-if="downloaded" class="stat-message" role="status">{{downloaded}}</p>
  <div class="panel stat-filters">
    <label><ElIcon><Location/></ElIcon><select v-model="area" aria-label="统计辖区" @change="overview">
      <option v-for="x in options" :key="x.id" :value="x.id">{{x.title}}</option>
    </select></label>
    <div class="periods">
      <button v-for="n in [1,7,30]" :key="n" :aria-pressed="from===day(n)&&to===day(1)" @click="preset(n)">{{n===1?'今日':'近 '+n+' 天'}}</button>
    </div>
    <div class="dates">
      <input v-model.lazy="from" aria-label="统计开始日" type="date" @change="overview"/>至
      <input v-model.lazy="to" aria-label="统计结束日" type="date" @change="overview"/>
    </div>
  </div>
  <template v-if="snapshot">
    <div class="stat-rates" v-memo="[snapshot]">
      <button v-for="item in summary" :key="item.key" class="panel" :style="{'--ink':item.color}" @click="detail(item.key,1,true)">
        <span>{{item.name}}<strong>{{item.percent}}</strong>
          <small>{{item.d?item.n+' / '+item.d+' '+(item.base==='dueTasks'?'班':'单'):'暂无'+labels[item.base]}}</small>
        </span>
        <svg aria-hidden="true" viewBox="-50 -50 100 100">
          <path v-for="i in 48" :key="i" :transform="'rotate('+7.5*(i-1)+')'" d="M0 -46v10" :class="{lit:i<=item.ticks}" :style="{'--i':i}"/>
        </svg>
      </button>
    </div>
    <div class="stat-body">
      <section ref="list" class="panel stat-list">
        <div v-for="group in groups" :key="group.name">
          <h2>{{group.name}}</h2>
          <button v-for="k in group.keys" :key="k" :aria-pressed="metric===k" :data-stat="k" @click="detail(k,1,true)">
            {{labels[k]}}<b>{{snapshot[k]}}</b><ElIcon><ArrowRight/></ElIcon>
          </button>
        </div>
      </section>
      <section ref="records" tabindex="-1" class="panel stat-detail" :aria-busy="busy">
        <div class="stat-caption">
          <div><h2>{{labels[metric]}}<span>{{snapshot[metric]}} 条</span></h2>
            <p>{{scope}} · {{from}}{{from!==to?' 至 '+to:''}}</p></div>
          <ElButton class="stat-back" text @click="returnToMetrics">返回指标</ElButton>
        </div>
        <p class="definition">{{notes[metric]}}</p>
        <div v-if="error" role="alert" class="notice"><p class="error">{{error}}</p>
          <ElButton text @click="changed?overview():detail(metric,page)">{{changed?'重新统计':'重试'}}</ElButton>
        </div>
        <div v-else-if="busy" class="notice">正在核对明细…</div>
        <div v-else-if="!rows.length" class="notice">当前范围内没有「{{labels[metric]}}」记录</div>
        <template v-else>
          <div :key="metric+page" class="stat-rows">
            <article v-for="row in rows" :key="row.id">
              <ElIcon><Location v-if="row.taskId"/><Document v-else-if="row.entity==='order'"/><Calendar v-else/></ElIcon>
              <div><b>{{row.label}}</b><small>{{entity[row.entity]}} #{{row.id}}<template v-if="row.taskId"> · 所属班次 #{{row.taskId}}</template></small></div>
            </article>
          </div>
          <div v-if="pages>1" class="stat-pager">
            <ElButton :disabled="page===1" :icon="ArrowLeft" @click="detail(metric,page-1)">上一页</ElButton>
            <span>{{page}} / {{pages}}</span>
            <ElButton :disabled="page>=pages" @click="detail(metric,page+1)">下一页<ElIcon><ArrowRight/></ElIcon></ElButton>
          </div>
        </template>
      </section>
    </div>
  </template>
  <div v-else-if="error" role="alert" class="notice panel"><p class="error">{{error}}</p><ElButton text @click="overview">重试</ElButton></div>
  <div v-else class="notice panel">正在汇总统计…</div>
</main>
</template>
