<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowLeft,Right,Picture} from '@element-plus/icons-vue'
import {HttpError,request} from './api'
import {all,mutation} from './planning'
import {category,phases,time,type OrderDetail,type Stage} from './orders'

type Candidate={id:string;version:number;code:string;originalNote?:string;status:Stage;createdAt:string}
const props=defineProps<{item:OrderDetail;mode:'merge'|'void';canView:boolean}>()
const emit=defineEmits<{close:[];reload:[];expired:[message:string];saved:[message:string];view:[order:string,files:string[],index:number,title:string]}>()
const merge=props.mode==='merge'
const label=merge?'合并':'作废'
const path='/orders/'+props.item.id
const candidates=ref<Candidate[]>([]),target=ref<OrderDetail>()
const loading=ref(false),saving=ref(false),preview=ref(false),conflict=ref(false)
const error=ref(''),reason=ref(''),heading=ref<HTMLElement>()
const life=new AbortController(),send=mutation()
const photos=computed(()=>props.item.sources.reduce((n,s)=>n+s.fileIds.length,0))
function cancel(){
  return !saving.value&&(conflict.value||(!preview.value&&!reason.value)||confirm('放弃未提交的'+label+'意见？'))
}
defineExpose({cancel})
function fail(e:unknown){
  if(life.signal.aborted)return
  if(e instanceof HttpError){
    if(e.status===401||e.status===403){emit('expired',e.message);return}
    conflict.value=[404,409].includes(e.status)
    error.value=e.message
  }else error.value=e instanceof Error&&e.name==='Error'?e.message:'读取失败，请重试'
}
async function load(row?:Candidate){
  if(loading.value||saving.value)return
  loading.value=true
  error.value=''
  target.value=undefined
  try{
    if(!row)candidates.value=await all<Candidate>(path+'/merge-targets',life.signal)
    else{
      const next=await request<OrderDetail>('/orders/'+row.id,{signal:life.signal})
      if(next.version!==row.version||next.status!==row.status)throw new HttpError(409,'目标工单已变化，请重读后再选择')
      target.value=next
    }
  }catch(e){fail(e)}
  finally{loading.value=false}
}
async function submit(){
  if(saving.value||loading.value||conflict.value||merge&&!target.value)return
  error.value=''
  if(!reason.value.trim()){error.value='请填写'+label+'原因';return}
  if(!preview.value){preview.value=true;return}
  const dest=target.value
  const input={version:props.item.version,reason:reason.value.trim(),...(merge&&dest?{targetOrderId:dest.id,targetVersion:dest.version}:{})}
  saving.value=true
  try{
    await send(path+'/'+props.mode,input,life.signal)
    if(!life.signal.aborted)emit('saved',props.item.code+(merge?' 已合并至 '+dest!.code:' 已作废'))
  }catch(e){fail(e)}
  finally{saving.value=false}
}
onMounted(()=>{
  heading.value?.focus({preventScroll:true})
  window.scrollTo(0,0)
  if(merge)void load()
})
onUnmounted(()=>life.abort())
</script>

<template>
<div class="resolution">
  <div class="titlebar">
    <div><h1 ref="heading" tabindex="-1">{{label}}工单</h1><p>{{category(item.category)}} · {{item.pointName}}</p></div>
    <ElButton :icon="ArrowLeft" :disabled="saving" @click="cancel()&&emit('close')">返回工单</ElButton>
  </div>
  <div class="resolve-grid">
    <section class="panel source-order">
      <div class="pair"><h2>{{merge?'待合并':'待作废'}} · {{item.code}}</h2><span class="stage">待派单</span></div>
      <small>涉及 {{item.sources.length}} 条上报 · {{photos}} 张照片</small>
      <article v-for="s in item.sources" :key="s.id">
        <small>上报 #{{s.id}} · {{time(s.createdAt)}}</small>
        <b>{{s.note}}</b>
        <div v-if="canView" class="files">
          <ElButton v-for="(id,i) in s.fileIds" :key="id" :icon="Picture" @click="emit('view',item.id,s.fileIds,i,'原工单 · 上报 #'+s.id)">照片 {{i+1}}</ElButton>
        </div>
      </article>
      <p v-if="!item.sources.length">当前工单没有关联上报</p>
    </section>
    <section v-if="merge" class="panel destinations">
      <div class="pair">
        <h2>保留的工单</h2>
        <ElButton v-if="target&&!preview&&!conflict" text @click="target=undefined">重新选择</ElButton>
      </div>
      <p v-if="loading">正在核对候选工单…</p>
      <template v-else-if="target">
        <div class="pair"><b>{{target.code}}</b><span class="stage" :class="target.status">{{phases[target.status]}}</span></div>
        <small>{{target.assigneeName||'未指派'}} · {{target.dueAt?'截止 '+time(target.dueAt):'期限待定'}}</small>
        <article v-for="s in target.sources" :key="s.id">
          <small>上报 #{{s.id}} · {{time(s.createdAt)}}</small>
          <b>{{s.note}}</b>
          <div v-if="canView" class="files">
            <ElButton v-for="(id,i) in s.fileIds" :key="id" :icon="Picture" @click="emit('view',target!.id,s.fileIds,i,'目标工单 · 上报 #'+s.id)">照片 {{i+1}}</ElButton>
          </div>
        </article>
      </template>
      <template v-else-if="candidates.length">
        <small>同点位、同类别的未结工单 · {{candidates.length}} 条</small>
        <button v-for="o in candidates" :key="o.id" :disabled="conflict" @click="load(o)">
          <span class="pair"><b>{{o.code}}</b><span class="stage" :class="o.status">{{phases[o.status]}}</span></span>
          <p>{{o.originalNote||'暂无原始描述'}}</p><small>{{time(o.createdAt)}} 创建</small>
        </button>
      </template>
      <p v-else-if="!error">同点位暂无其他同类未结工单</p>
      <ElButton v-if="!target&&!loading&&!conflict" text @click="load()">刷新候选</ElButton>
    </section>
    <form class="panel resolve-form" @submit.prevent="submit">
      <h2>{{preview?'确认处理范围':'处理影响'}}</h2>
      <div v-if="merge&&target" class="direction">{{item.code}} <ElIcon><Right/></ElIcon> {{target.code}}</div>
      <p v-if="merge">原单将作废，全部上报及其照片移至保留工单。保留工单的阶段、整改员和期限不变。</p>
      <p v-else>原单将作废，保留上报和照片，后续不能派单。上报人将收到作废通知。</p>
      <p v-if="merge&&target">合并后共 {{item.sources.length+target.sources.length}} 条上报，原单上报人将收到通知。</p>
      <strong v-if="preview">{{label}}原因　{{reason.trim()}}</strong>
      <label v-else>{{label}}原因<textarea v-model="reason" rows="3" maxlength="500" required :disabled="conflict" placeholder="填写现场核查依据"/></label>
      <p v-if="error" class="error" role="alert">{{error}}</p>
      <ElButton v-if="conflict" @click="emit('reload')">重读工单</ElButton>
      <div v-else class="commit">
        <ElButton v-if="preview" :disabled="saving" @click="preview=false;error=''">返回修改</ElButton>
        <ElButton type="primary" native-type="submit" :loading="saving" :disabled="loading||(merge&&!target)">{{preview?'确认':'核对'}}{{label}}</ElButton>
      </div>
    </form>
  </div>
</div>
</template>

<style scoped>
.resolution{overflow-wrap:anywhere;animation:order-in .26s ease-out}
.resolution h1:focus{outline:none}
.resolve-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,315px),1fr));align-items:start;gap:16px;margin-top:20px}
.panel{padding:22px}
.destinations,.source-order{max-height:70vh;overflow:auto}
article,.destinations>button:not(.el-button){border-top:1px solid var(--line);margin-top:14px;padding-top:14px}
article b{display:block;margin:8px 0 12px}
.destinations>button:not(.el-button){display:block;width:100%;text-align:left;border:1px solid var(--line);padding:14px;border-radius:14px}
.destinations>button:not(.el-button):hover{background:#f4f6f8}
.destinations p,.destinations>.pair+.pair{margin-top:10px}
.resolve-form{display:grid;gap:14px;line-height:1.65}
.direction{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-weight:600;padding:12px 16px;color:#126b53;background:#e7f6f0;border-radius:12px}
.resolve-form textarea{display:block;margin-top:6px;width:100%;resize:vertical}
.commit .el-button{height:38px;border-radius:22px;flex:1;margin:0}
@media(max-width:1080px){.destinations+.resolve-form{grid-column:1/-1}}
@media(max-width:720px){.panel{padding:16px}.resolve-grid{grid-template-columns:1fr}.titlebar{flex-wrap:wrap}}
</style>
