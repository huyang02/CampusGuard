<script setup lang="ts">
import {ref,onMounted,onUnmounted,nextTick} from 'vue'
import {ElButton,ElIcon,ElInput} from 'element-plus'
import {Refresh,Search,Close,Picture,Location,Files,ArrowRight} from '@element-plus/icons-vue'
import {request,HttpError,trackedFetch,type User,type Page} from './api'
import {phases,events,priority,category,time,type Stage,type Order,type OrderDetail} from './orders'
import OrderResolution from './OrderResolution.vue'
import OrderReview from './OrderReview.vue'
import OrderEditor from './OrderEditor.vue'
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
const items=ref<Order[]>([]),detail=ref<OrderDetail>(),size=8
const busy=ref(false),page=ref(1),total=ref(0),error=ref(''),receipt=ref('')
const defaults={keyword:'',from:'',to:'',overdue:false}
const applied=ref({...defaults}),form=ref({...defaults}),status=ref<Stage|''>('')
const viewer=ref<HTMLDialogElement>(),photo=ref(''),failed=ref(false),file=ref('')
const tab=ref<'source'|'round'|'event'>('source')
let ctrl=new AbortController(),picture=new AbortController()
function cancel(){return (!editor.value||editor.value.cancel())&&(!review.value||review.value.cancel())&&(!resolution.value||resolution.value.cancel())}
defineExpose({cancel})
function clearPhoto(){
  picture.abort()
  if(photo.value)URL.revokeObjectURL(photo.value)
  photo.value=''
  failed.value=false
}
function reset(){
  clearPhoto()
  viewer.value?.close()
  ctrl.abort()
  ctrl=new AbortController()
  reviewing.value=false
  editing.value=false
  resolving.value=undefined
  detail.value=undefined
  tab.value='source'
}
function expired(message:string){
  reset()
  items.value=[]
  emit('expired',message)
}
async function view(id:string,order=detail.value?.id){
  if(!canView||!detail.value)return
  clearPhoto()
  file.value=id
  picture=new AbortController()
  const signal=picture.signal
  if(!viewer.value?.open)viewer.value?.showModal()
  try{
    const response=await trackedFetch('/api/admin/v1/orders/'+order+'/files/'+id,
      {cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])})
    if(signal.aborted)return
    if([401,403].includes(response.status)){expired('工单材料权限已变化，请重新登录');return}
    if(!response.ok)throw Error()
    const blob=await response.blob()
    if(!['image/jpeg','image/png'].includes(blob.type))throw Error()
    if(!signal.aborted)photo.value=URL.createObjectURL(blob)
  }catch{if(!signal.aborted)failed.value=true}
}
async function load(stage=status.value,n=page.value,filters=applied.value,id='',message='',force=false):Promise<void>{
  if(busy.value||(!force&&!cancel()))return
  if(filters.from&&filters.to&&filters.from>filters.to){error.value='开始日期不能晚于结束日期';return}
  reset()
  const signal=ctrl.signal
  status.value=stage
  applied.value={...filters}
  form.value={...filters}
  page.value=n
  busy.value=true
  error.value=''
  receipt.value=message
  try{
    const params=new URLSearchParams({page:String(n),size:String(size)})
    if(stage)params.set('status',stage)
    if(filters.overdue)params.set('overdue','true')
    if(filters.keyword.trim())params.set('keyword',filters.keyword.trim())
    if(filters.from)params.set('from',filters.from)
    if(filters.to)params.set('to',filters.to)
    const data=await request<Page<Order>>('/orders?'+params,{signal})
    if(signal.aborted)return
    items.value=data.items
    total.value=data.total
    if(!items.value.length&&n>1){
      busy.value=false
      return load(stage,1,filters,id,message,true)
    }
    const row=items.value.find(i=>i.id===id)||items.value[0]
    if(row){
      const current=await request<OrderDetail>('/orders/'+row.id,{signal})
      if(!signal.aborted){
        detail.value=current
        Object.assign(row,{actions:current.actions,status:current.status,overdue:current.overdue,
          assigneeName:current.assigneeName,dueAt:current.dueAt,priority:current.priority})
      }
    }
  }catch(e){
    if(signal.aborted)return
    items.value=[]
    total.value=0
    if(e instanceof HttpError&&[401,403].includes(e.status)){expired(e.message);return}
    error.value=e instanceof HttpError?e.message:'读取失败，请刷新重试'
  }finally{if(!signal.aborted)busy.value=false}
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
    <div><h1>工单管理</h1><p>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <ElButton :icon="Refresh" :disabled="busy" @click="load(status,page,applied,detail?.id)">刷新</ElButton>
  </div>
  <div class="panel order-filters">
    <nav aria-label="工单状态">
      <button :aria-pressed="!status" :disabled="busy" @click="load('',1)">全部</button>
      <button v-for="(text,key) in phases" :key="key" :aria-pressed="status===key" :disabled="busy" @click="load(key,1)">{{text}}</button>
    </nav>
    <form @submit.prevent="load(status,1,form)">
      <ElInput v-model="form.keyword" aria-label="工单编号或地点" :prefix-icon="Search" placeholder="工单编号或地点" maxlength="80" clearable/>
      <div class="dates">
        <label>创建日期<input type="date" v-model="form.from" aria-label="开始日期" max="9999-12-31"/></label>
        至<input type="date" v-model="form.to" aria-label="结束日期" max="9999-12-31"/>
      </div>
      <label><input type="checkbox" v-model="form.overdue"/> 仅逾期</label>
      <ElButton native-type="submit" :disabled="busy">查询</ElButton>
      <ElButton text :disabled="busy" @click="load('',1,defaults)">重置</ElButton>
    </form>
  </div>
  <div v-if="receipt" class="result" role="status">{{receipt}}<button @click="load('',1,defaults)">查看全部 <ElIcon><ArrowRight/></ElIcon></button></div>
  <p v-if="error" role="alert" class="error">{{error}}</p>
  <section v-if="!items.length" class="panel empty">
    <ElIcon><Files/></ElIcon><h2>{{busy?'正在读取工单…':error?'无法显示工单':'未找到符合条件的工单'}}</h2>
    <ElButton v-if="!busy" text @click="load('',1,defaults)">清除筛选</ElButton>
  </section>
  <div v-else class="order-grid">
    <section class="panel order-list">
      <div class="bar"><h2>辖区工单</h2><span>共 {{total}} 条</span></div>
      <button v-for="o in items" :key="o.id" :disabled="busy" :aria-pressed="detail?.id===o.id"
        @click="load(status,page,applied,o.id)">
        <span class="summary">
          <small>{{o.code}} · {{category(o.category)}}</small>
          <b>{{o.originalNote||o.pointName}}</b>
          <p>{{o.pointName}}</p>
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
    <section v-if="detail" class="panel order-card" :key="detail.id">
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
      <div class="history" :key="tab">
        <template v-if="tab==='event'">
          <article v-for="e in detail.events" :key="e.id">
            <b>{{events[e.action]||e.action}} · {{e.actor}}</b>
            <p v-if="e.assigneeName">{{e.oldAssigneeName?e.oldAssigneeName+' → ':''}}{{e.assigneeName}}</p>
            <p v-if="e.action==='merge'&&e.targetCode">{{e.targetCode===detail.code?'并入来源 '+e.sourceCode:'合并至 '+e.targetCode}}</p>
            <p v-else-if="e.sourceCode||e.targetCode">{{e.sourceCode||e.targetCode}}</p>
            <p v-if="e.reason">{{e.reason}}</p><small>{{time(e.at)}}</small>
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
            <div v-if="canView" class="files">
              <ElButton v-for="(f,i) in r.fileIds" :key="f" :icon="Picture" @click="view(f)">照片 {{i+1}}</ElButton>
            </div>
            <small v-else-if="r.fileIds.length">当前账号无照片查看权限</small>
            <div v-if="'roundNo' in r" class="review-result">
              <b>{{r.decision==='approve'?'复查通过':r.decision==='return'?'退回整改':'待复查'}}</b>
              <p v-if="r.reason">{{r.reason}}</p><small v-if="r.reviewedAt">{{time(r.reviewedAt)}}</small>
            </div>
          </article>
        </template>
      </div>
    </section>
    <div v-else class="panel empty">正在核对工单…</div>
  </div>
  </template>
  <dialog ref="viewer" aria-label="工单照片" @click.self="viewer?.close()" @close="clearPhoto">
    <ElButton circle aria-label="关闭照片" :icon="Close" @click="viewer?.close()"/>
    <img v-if="photo" :src="photo" alt="工单证据"/>
    <div v-else-if="failed">照片暂时不可用 <ElButton @click="view(file)">重新加载</ElButton></div>
    <div v-else>正在读取照片…</div>
  </dialog>
</main>
</template>
