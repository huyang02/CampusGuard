<script setup lang="ts">
import {ref,shallowRef,onMounted,onUnmounted,nextTick} from 'vue'
import {ElButton,ElIcon,ElInput} from 'element-plus'
import {Refresh,Search,Picture,Location,Files,ArrowRight} from '@element-plus/icons-vue'
import {request,HttpError,type User,type Page} from './api'
import {phases,events,priority,category,time,type Stage,type Order,type OrderDetail} from './orders'
import {useOrderPhoto,type OrderPhoto} from './orderPhoto'
import OrderResolution from './OrderResolution.vue'
import OrderReview from './OrderReview.vue'
import OrderEditor from './OrderEditor.vue'
import EvidenceViewer from './EvidenceViewer.vue'
import './case-desk.css'
import './dispatch.css'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const canView=props.user.permissions.includes('campus:order:evidence')
const resolution=ref<InstanceType<typeof OrderResolution>>(),resolving=ref<'merge'|'void'>()
const review=ref<InstanceType<typeof OrderReview>>(),reviewing=ref(false)
const reviewButton=ref<InstanceType<typeof ElButton>>()
async function leaveReview(){
  reviewing.value=false
  await nextTick()
  reviewButton.value?.$el.focus()
}
const editor=ref<InstanceType<typeof OrderEditor>>(),editing=ref(false)
const items=shallowRef<Order[]>([]),detail=shallowRef<OrderDetail>(),size=8
const list=ref<HTMLElement>(),card=ref<HTMLElement>()
async function openOrder(id:string){
  await select(id)
  if(!matchMedia('(max-width:870px)').matches||id!==detail.value?.id)return
  await nextTick()
  card.value?.focus({preventScroll:true})
  card.value?.scrollIntoView({block:'start'})
}
function backToList(){list.value?.querySelector<HTMLElement>('button[aria-pressed=true]')?.focus()}
const busy=ref(false),page=ref(1),total=ref(0),error=ref(''),receipt=ref('')
const pending=ref(''),retry=shallowRef<()=>void>(),dateError=ref(false)
const defaults={keyword:'',from:'',to:'',overdue:false}
const applied=ref({...defaults}),form=ref({...defaults}),status=ref<Stage|''>('')
const {photo,failed,clear:clearPhoto,show,broken}=useOrderPhoto(expired)
const target=shallowRef<{order:string;files:string[];index:number;title:string;visible?:OrderPhoto}>()
const tab=ref<'source'|'round'|'event'>('source')
let ctrl=new AbortController()
function cancel(){return (!editor.value||editor.value.cancel())&&(!review.value||review.value.cancel())&&(!resolution.value||resolution.value.cancel())}
defineExpose({cancel})
function reset(){
  clearPhoto()
  target.value=undefined
  ctrl.abort()
  ctrl=new AbortController()
  reviewing.value=false
  editing.value=false
  resolving.value=undefined
  detail.value=undefined
  tab.value='source'
  pending.value=error.value=''
  dateError.value=false
  retry.value=undefined
  busy.value=false
  return ctrl.signal
}
function expired(message:string){
  reset()
  items.value=[]
  total.value=0
  emit('expired',message)
}
function view(order:string,files:string[],index:number,title:string,visible?:OrderPhoto){
  if(!canView||!detail.value||!files[index])return
  target.value={order,files,index,title,visible}
  void show(order,files[index],visible)
}
function switchPhoto(index:number){
  const group=target.value
  if(group)view(group.order,group.files,index,group.title,group.visible)
}
function retryPhoto(){
  const group=target.value
  if(group)void show(group.order,group.files[group.index])
}
function closePhoto(){
  target.value=undefined
  clearPhoto()
}
function fail(e:unknown,again:()=>void){
  if(e instanceof HttpError&&[401,403].includes(e.status)){expired(e.message);return}
  error.value=e instanceof HttpError?e.message:'读取失败，请重试'
  retry.value=again
}
async function select(id:string,fromList=false){
  if(id===pending.value||id===detail.value?.id||!cancel())return
  const signal=reset()
  pending.value=id
  try{
    const current=await request<OrderDetail>('/orders/'+id,{signal})
    if(signal.aborted)return
    if(current.id!==id)throw Error()
    if((status.value&&current.status!==status.value)||(applied.value.overdue&&!current.overdue)){
      // A second state change between list and detail must not start a polling loop.
      if(fromList){
        error.value='工单状态已变化，请重新读取列表'
        retry.value=()=>load()
      }else void load()
      return
    }
    detail.value=current
    items.value=items.value.map(row=>row.id===id?{
      ...row,version:current.version,actions:current.actions,status:current.status,overdue:current.overdue,
      assigneeId:current.assigneeId,assigneeName:current.assigneeName,dueAt:current.dueAt,
      pointName:current.pointName,priority:current.priority
    }:row)
  }catch(e){
    if(!signal.aborted)fail(e,()=>select(id))
  }finally{if(!signal.aborted)pending.value=''}
}
async function load(stage=status.value,n=page.value,filters=applied.value,id='',message='',force=false){
  if(filters.from&&filters.to&&filters.from>filters.to){
    dateError.value=true
    return
  }
  if(!force&&!cancel())return
  const signal=reset()
  const criteria={...filters}
  busy.value=true
  receipt.value=message
  if(force){
    items.value=[]
    total.value=0
    status.value=stage
    form.value={...criteria}
    applied.value=criteria
    page.value=n
  }
  try{
    const params=new URLSearchParams({page:String(n),size:String(size)})
    if(stage)params.set('status',stage)
    if(criteria.overdue)params.set('overdue','true')
    if(criteria.keyword.trim())params.set('keyword',criteria.keyword.trim())
    if(criteria.from)params.set('from',criteria.from)
    if(criteria.to)params.set('to',criteria.to)
    const data=await request<Page<Order>>('/orders?'+params,{signal})
    if(signal.aborted)return
    if(!data.items.length&&n>1&&data.total<=(n-1)*size){
      void load(stage,Math.max(1,Math.ceil(data.total/size)),criteria,id,message,force)
      return
    }
    status.value=stage
    applied.value=criteria
    form.value={...criteria}
    page.value=n
    if(!id&&list.value)list.value.scrollTop=0
    items.value=data.items
    total.value=data.total
    const match=items.value.find(i=>i.id===id)
    busy.value=false
    if(force&&id&&!match){
      // Keyword search is partial. Never open another order under a write receipt.
      error.value='当前页未找到原工单，请重新读取或按编号核对'
      retry.value=()=>load(stage,n,criteria,id,message,true)
      return
    }
    const row=match||items.value[0]
    if(row)void select(row.id,true)
  }catch(e){
    if(signal.aborted)return
    form.value={...applied.value}
    fail(e,()=>load(stage,n,criteria,id,message,force))
  }finally{if(!signal.aborted)busy.value=false}
}
function filter(stage:Stage|''){
  if(stage===status.value&&page.value===1&&!busy.value&&!error.value)return
  void load(stage,1)
}
function reread(message=''){
  if(detail.value)void load('',1,{...defaults,keyword:detail.value.code},detail.value.id,message,true)
}
onMounted(()=>load())
onUnmounted(reset)
</script>

<template>
<main class="shell dispatch">
  <OrderReview v-if="reviewing&&detail" ref="review" :item="detail" @expired="expired" @close="leaveReview"
    @saved="reread" @reload="reread()" @view="view"/>
  <OrderResolution v-else-if="resolving&&detail" ref="resolution" :item="detail" :mode="resolving" :can-view="canView"
    @expired="expired" @close="resolving=undefined" @reload="reread()" @saved="reread" @view="view"/>
  <template v-else>
  <div class="titlebar">
    <div><h1>工单管理</h1><p v-if="user.grants.length" class="scope"><ElIcon aria-hidden="true"><Location/></ElIcon>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <ElButton :icon="Refresh" :disabled="busy" @click="load(status,page,applied,detail?.id)">刷新</ElButton>
  </div>
  <div class="order-filters">
    <nav aria-label="工单状态">
      <button :aria-pressed="!status" @click="filter('')">全部</button>
      <button v-for="(text,key) in phases" :key="key" :aria-pressed="status===key" @click="filter(key)">{{text}}</button>
    </nav>
    <form @submit.prevent="load(status,1,form)">
      <ElInput :disabled="busy" v-model="form.keyword" aria-label="工单编号或地点" :prefix-icon="Search" placeholder="工单编号或地点" maxlength="80" clearable/>
      <div class="dates">
        <label>创建日期<input type="date" :disabled="busy" v-model="form.from" aria-label="开始日期" max="9999-12-31"/></label>
        至<input type="date" :disabled="busy" v-model="form.to" aria-label="结束日期" max="9999-12-31"/>
      </div>
      <label><input type="checkbox" :disabled="busy" v-model="form.overdue"/> 仅逾期</label>
      <ElButton native-type="submit" :disabled="busy">查询</ElButton>
      <ElButton text :disabled="busy" @click="load('',1,defaults)">重置</ElButton>
    </form>
  </div>
  <div v-if="receipt" class="result" role="status">{{receipt}}<button @click="load('',1,defaults)">查看全部 <ElIcon><ArrowRight/></ElIcon></button></div>
  <p v-if="dateError&&form.from&&form.to&&form.from>form.to" role="alert" class="error">开始日期不能晚于结束日期</p>
  <p v-else-if="error" role="alert" class="error">{{error}} <ElButton v-if="retry" text @click="retry()">重试读取</ElButton></p>
  <section v-if="!items.length" class="panel empty">
    <ElIcon><Files/></ElIcon><h2>{{busy?'正在读取工单…':error?'无法显示工单':'未找到符合条件的工单'}}</h2>
    <ElButton v-if="!busy" text @click="load('',1,defaults)">清除筛选</ElButton>
  </section>
  <div v-else class="order-grid">
    <section class="panel order-list" ref="list" aria-label="辖区工单">
      <div class="bar"><h2>辖区工单</h2><span>共 {{total}} 条</span></div>
      <button v-for="o in items" :key="o.id" :disabled="busy" :aria-pressed="(pending||detail?.id)===o.id"
        @click="openOrder(o.id)">
        <span class="summary">
          <small>{{o.code}} · {{category(o.category)}}</small>
          <b>{{o.originalNote||o.pointName}}</b>
          <p v-if="o.originalNote&&o.originalNote!==o.pointName">{{o.pointName}}</p>
        </span>
        <span class="assignment"><b>{{o.assigneeName||'未指派'}}</b><small :class="{late:o.overdue}">{{o.overdue?'已逾期 · ':''}}{{o.dueAt?time(o.dueAt):'待定期限'}}</small></span>
        <span class="stage" :class="o.status">{{phases[o.status]}}</span>
      </button>
      <div v-if="total>size" class="bar">
        <ElButton :disabled="busy||page<=1" @click="load(status,page-1)">上一页</ElButton>
        {{page}} / {{Math.ceil(total/size)}}
        <ElButton :disabled="busy||page*size>=total" @click="load(status,page+1)">下一页</ElButton>
      </div>
    </section>
    <section v-if="detail" class="panel order-card" ref="card" tabindex="-1" aria-label="工单资料" :key="detail.id">
      <ElButton class="queue-back" text @click="backToList">返回工单列表</ElButton>
      <div class="pair"><small>{{detail.code}}</small><strong class="stage" :class="detail.status">{{phases[detail.status]}}</strong></div>
      <h2>{{category(detail.category)}}</h2>
      <p><ElIcon><Location/></ElIcon> {{detail.pointName}}</p>
      <div class="facts">
        <div><small>整改员</small><b>{{detail.assigneeName||'未指派'}}</b></div>
        <div><small>优先级</small><b>{{priority(detail)}}</b></div>
        <div :class="{late:detail.overdue}"><small>{{detail.overdue?'已逾期':'整改期限'}}</small><b>{{detail.dueAt?time(detail.dueAt):'待定'}}</b></div>
      </div>
      <OrderEditor v-if="editing" ref="editor" :item="detail" @close="editing=false" @reload="reread()" @saved="reread" @expired="expired"/>
      <ElButton v-else-if="detail.actions.includes('review')&&detail.rounds.length" ref="reviewButton" type="primary" class="dispatch-action" @click="reviewing=true">复查整改</ElButton>
      <p v-else-if="detail.status==='review'&&canView&&user.permissions.includes('campus:order:review')&&detail.rounds.some(r=>r.workerId===user.id)">你参与过此单整改，须由其他管理员复查。</p>
      <ElButton v-else-if="detail.actions.includes('assign')||detail.actions.includes('transfer')" type="primary" class="dispatch-action" @click="editing=true">{{detail.actions.includes('assign')?'安排整改':'转派工单'}}</ElButton>
      <div v-if="!editing&&(detail.actions.includes('merge')||detail.actions.includes('void'))" class="resolve-options">
        <ElButton v-if="detail.actions.includes('merge')" @click="resolving='merge'">合并工单</ElButton>
        <ElButton v-if="detail.actions.includes('void')" @click="resolving='void'">作废工单</ElButton>
      </div>
      <nav aria-label="工单详情">
        <button :aria-pressed="tab==='source'" @click="tab='source'">原始上报 {{detail.sources.length}}</button>
        <button :aria-pressed="tab==='round'" @click="tab='round'">整改轮次 {{detail.rounds.length}}</button>
        <button :aria-pressed="tab==='event'" @click="tab='event'">处理记录</button>
      </nav>
      <div class="history" :class="{timeline:tab==='event'}" :key="tab">
        <template v-if="tab==='event'">
          <article v-for="e in detail.events" :key="e.id" :data-action="e.action">
            <div class="event-meta">
              <b>{{events[e.action]||e.action}} · {{e.actor}}</b>
              <time :datetime="e.at">{{time(e.at)}}</time>
            </div>
            <p v-if="e.assigneeName">{{e.oldAssigneeName?e.oldAssigneeName+' → ':''}}{{e.assigneeName}}</p>
            <p v-if="e.action==='merge'&&e.targetCode">{{e.targetCode===detail.code?'并入来源 '+e.sourceCode:'合并至 '+e.targetCode}}</p>
            <p v-else-if="e.sourceCode||e.targetCode">{{e.sourceCode||e.targetCode}}</p>
            <p class="event-note" v-if="e.reason">{{e.reason}}</p>
          </article>
          <p v-if="!detail.events.length">暂无处理记录</p>
        </template>
        <template v-else>
          <p v-if="tab==='round'&&!detail.rounds.length">尚未提交整改材料</p>
          <p v-if="tab==='source'&&!detail.sources.length">当前工单暂无关联上报</p>
          <article v-for="r in tab==='source'?detail.sources:detail.rounds" :key="r.id">
            <template v-if="'roundNo' in r">
              <b>第 {{r.roundNo}} 轮 · {{r.workerName}}</b>
              <small>{{time(r.submittedAt)}} 提交</small>
            </template>
            <template v-else><b>上报 #{{r.id}}</b><small>{{time(r.createdAt)}} 提交</small></template>
            <p>{{r.note}}</p>
            <div v-if="canView&&r.fileIds.length" class="files">
              <ElButton v-for="(f,i) in r.fileIds" :key="f" :icon="Picture" @click="view(detail.id,r.fileIds,i,'roundNo' in r?'第 '+r.roundNo+' 轮整改':'上报 #'+r.id)">照片 {{i+1}}</ElButton>
            </div>
            <small v-else-if="r.fileIds.length">当前账号无照片查看权限</small>
            <div v-if="'roundNo' in r" class="review-result" :data-decision="r.decision">
              <b>{{r.decision==='approve'?'复查通过':r.decision==='return'?'退回整改':'待复查'}}</b>
              <p v-if="r.reason">{{r.reason}}</p><small v-if="r.reviewedAt">{{time(r.reviewedAt)}}</small>
            </div>
          </article>
        </template>
      </div>
    </section>
    <div v-else class="panel empty">{{busy||pending?'正在核对工单…':'暂时无法读取工单，请重试'}}</div>
  </div>
  </template>
  <EvidenceViewer v-if="target" :title="target.title" close-label="关闭照片" alt="工单证据"
    :index="target.index" :count="target.files.length" :src="photo?.url" :failed="failed"
    @change="switchPhoto" @close="closePhoto" @broken="broken" @retry="retryPhoto"/>
</main>
</template>
