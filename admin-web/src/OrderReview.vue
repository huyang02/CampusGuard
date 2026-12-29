<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowLeft,Check,RefreshLeft} from '@element-plus/icons-vue'
import {HttpError,request} from './api'
import {mutation} from './planning'
import {category,phases,time,type OrderDetail} from './orders'
import ReviewPhoto from './ReviewPhoto.vue'
import type {OrderPhoto} from './orderPhoto'
import './review.css'

const props=defineProps<{item:OrderDetail}>()
const emit=defineEmits<{saved:[message:string];close:[];expired:[message:string];reload:[];view:[order:string,files:string[],index:number,title:string,photo:OrderPhoto]}>()
const heading=ref<HTMLElement>()
const sourceIndex=ref(0),roundIndex=ref(0)
const source=computed(()=>props.item.sources[sourceIndex.value])
const round=computed(()=>props.item.rounds[roundIndex.value])
const latest=computed(()=>roundIndex.value===0&&!round.value.decision)
const decision=ref<'approve'|'return'>(),reason=ref(''),preview=ref(false),saving=ref(false)
const error=ref(''),conflict=ref(''),comment=ref<HTMLTextAreaElement>()
const send=mutation(),life=new AbortController()
const approve=computed(()=>decision.value==='approve')
function cancel(){
  return !saving.value&&(!decision.value&&!reason.value||!!conflict.value||confirm('放弃尚未提交的复查意见？'))
}
defineExpose({cancel})
function choose(value:'approve'|'return'){
  decision.value=value
  error.value=''
}
async function latestState(){
  conflict.value='工单已变化，请重新核对。'
  try{
    const data=await request<OrderDetail>('/orders/'+props.item.id,{signal:life.signal})
    const r=data.rounds[0]
    const conclusion=r?.decision==='approve'?'已通过':r?.decision==='return'?'已退回':'待复查'
    conflict.value='工单已更新为「'+phases[data.status]+'」'+(r?'，第 '+r.roundNo+' 轮'+conclusion:'')+'。本次未提交。'
  }catch(e){
    if(life.signal.aborted)return
    if(e instanceof HttpError&&[401,403].includes(e.status))emit('expired',e.message)
    else conflict.value='工单已变化，暂时无法核对最新状态，请重读工单。'
  }
}
async function submit(){
  if(!latest.value||!decision.value||saving.value||conflict.value)return
  const text=reason.value.trim()
  if(!approve.value&&!text){error.value='请说明未通过的原因和需要补充的材料';comment.value?.focus();return}
  error.value=''
  if(!preview.value){preview.value=true;return}
  saving.value=true
  try{
    const review={decision:decision.value,...(text?{reason:text}:{})}
    const receipt=await send<{status:'closed'|'assigned'}>('/rounds/'+round.value.id+'/review',
      {version:props.item.version,review},life.signal)
    if(!life.signal.aborted)emit('saved',props.item.code+' · 第 '+round.value.roundNo+' 轮'+
      (receipt.status==='closed'?'复查通过，工单已关闭':'已退回整改，原期限不变'))
  }catch(e){
    if(life.signal.aborted)return
    if(e instanceof HttpError&&[401,403].includes(e.status)){emit('expired',e.message);return}
    if(e instanceof HttpError&&[404,409].includes(e.status)){await latestState();return}
    error.value=e instanceof Error?e.message:'提交失败，请重试'
  }finally{saving.value=false}
}
onMounted(()=>{heading.value?.focus({preventScroll:true});window.scrollTo(0,0)})
onUnmounted(()=>life.abort())
</script>

<template>
<div class="review-desk">
  <div class="titlebar">
    <div><h1 tabindex="-1" ref="heading">整改复查</h1><p>{{item.code}} · {{category(item.category)}} · {{item.pointName}}</p></div>
    <ElButton :icon="ArrowLeft" :disabled="saving" @click="cancel()&&emit('close')">返回工单</ElButton>
  </div>
  <div class="comparison">
    <article class="panel original-proof">
      <div class="pair">
        <h2>原始上报</h2>
        <select v-if="item.sources.length>1" v-model="sourceIndex" aria-label="选择上报" :disabled="saving">
          <option v-for="(s,i) in item.sources" :value="i" :key="s.id">上报 #{{s.id}}</option>
        </select>
        <span v-else-if="source">#{{source.id}}</span>
      </div>
      <template v-if="source">
        <ReviewPhoto :order="item.id" :files="source.fileIds" title="原始上报" @view="p=>emit('view',item.id,source.fileIds,source.fileIds.indexOf(p.file),'原始上报 #'+source.id,p)" @expired="m=>emit('expired',m)"/>
        <p class="description">{{source.note}}</p><small>{{time(source.createdAt)}} 提交 · {{source.fileIds.length}} 张照片</small>
      </template>
      <p v-else>当前没有关联上报</p>
    </article>
    <article class="panel round-proof">
      <div class="pair">
        <h2>{{latest?'本轮整改':'历史整改'}}</h2>
        <select v-model="roundIndex" aria-label="选择整改轮次" :disabled="preview||saving||!!conflict" @change="error=''">
          <option v-for="(r,i) in item.rounds" :key="r.id" :value="i">第 {{r.roundNo}} 轮{{i===0?'（最新）':''}}</option>
        </select>
      </div>
      <ReviewPhoto :order="item.id" :files="round.fileIds" :title="'第'+round.roundNo+'轮整改'" @view="p=>emit('view',item.id,round.fileIds,round.fileIds.indexOf(p.file),'第 '+round.roundNo+' 轮整改',p)" @expired="m=>emit('expired',m)"/>
      <p class="description">{{round.note}}</p><small>{{round.workerName}} · {{time(round.submittedAt)}} 提交 · {{round.fileIds.length}} 张照片</small>
      <div v-if="round.decision" class="past">
        <b>{{round.decision==='approve'?'复查通过':'退回整改'}}</b>
        <span v-if="round.reason">{{round.reason}}</span><small v-if="round.reviewedAt">{{time(round.reviewedAt)}}</small>
      </div>
    </article>
  </div>
  <div v-if="conflict" class="panel verdict pair" role="alert">{{conflict}}<ElButton :disabled="saving" @click="emit('reload')">重读工单</ElButton></div>
  <div v-else-if="!latest" class="panel verdict pair">
    <p>历史轮次仅供查看。复查结论只适用于最新一轮。</p>
    <ElButton @click="roundIndex=0">返回最新一轮</ElButton>
  </div>
  <form v-else class="panel verdict" @submit.prevent="submit">
    <div class="verdict-heading">
      <h2>{{preview?'核对结论':'复查结论'}} · 第 {{round.roundNo}} 轮</h2>
      <small>整改员　{{round.workerName}}</small>
      <small v-if="item.dueAt" :class="{late:item.overdue}">原期限　{{time(item.dueAt)}}</small>
    </div>
    <div v-if="!preview" class="opinion">
      <div class="choices">
        <button type="button" :aria-pressed="decision==='approve'" @click="choose('approve')"><ElIcon><Check/></ElIcon> 通过关闭</button>
        <button type="button" :aria-pressed="decision==='return'" @click="choose('return')"><ElIcon><RefreshLeft/></ElIcon> 退回整改</button>
      </div>
      <textarea ref="comment" v-model="reason" rows="2" maxlength="500" aria-label="复查意见"
        :placeholder="decision==='return'?'请写明退回原因和补充要求（必填）':'填写复查意见（通过时可选）'"/>
    </div>
    <div v-else class="confirmation">
      <b>{{approve?'通过后工单将关闭':'退回给 '+round.workerName+'，保留原期限与优先级'}}</b>
      <p v-if="reason.trim()">{{reason.trim()}}</p>
    </div>
    <div class="review-submit">
      <ElButton v-if="preview" :disabled="saving" @click="preview=false;error=''">返回修改</ElButton>
      <ElButton type="primary" native-type="submit" :loading="saving" :disabled="!decision">
        {{!preview?'核对结论':approve?'确认通过并关闭':'确认退回整改'}}
      </ElButton>
    </div>
    <p v-if="error" role="alert" class="error">{{error}}</p>
  </form>
</div>
</template>
