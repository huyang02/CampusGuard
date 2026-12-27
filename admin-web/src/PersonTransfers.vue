<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
import {ElButton,ElPagination} from 'element-plus'
import {request,type Area,type User,type Page} from './api'
import {mutation,problem} from './planning'

defineProps<{user:User;areas:Area[]}>()
const emit=defineEmits<{close:[];expired:[message:string]}>()
const jobs={student:'师生',inspector:'巡检员',worker:'整改员'}
const states={pending:'待接收',accepted:'已接收',rejected:'已拒绝',withdrawn:'已撤回',expired:'已过期',stale:'档案已变更'}
const actions={accept:'接收',reject:'拒绝',withdraw:'撤回'}
type Ticket={id:string;name:string;personId:string;source:string;target:string;senderId:string;receiverId:string;
  reason:string;decisionReason:string;roles:(keyof typeof jobs)[];createdAt:string;state:keyof typeof states}
const rows=ref<Ticket[]>([]),total=ref(0),page=ref(1),size=8
const busy=ref(false),error=ref(''),notice=ref(''),reason=ref('')
const selected=ref<Ticket>(),action=ref<keyof typeof actions>()
const life=new AbortController(),send=mutation()
function canLeave(){
  return !busy.value&&(!reason.value||confirm('放弃未提交的移交意见？'))
}
defineExpose({canLeave})
function reset(){
  selected.value=action.value=undefined
  reason.value=error.value=''
}
function fail(e:unknown){
  if(!life.signal.aborted)error.value=problem(e,m=>emit('expired',m))
}
async function load(n=1,message=''){
  if(!canLeave())return
  reset()
  busy.value=true
  notice.value=message
  rows.value=[]
  page.value=n
  try{
    const data=await request<Page<Ticket>>('/transfers?page='+n+'&size='+size,{signal:life.signal})
    rows.value=data.items
    total.value=data.total
  }catch(e){fail(e)}
  finally{busy.value=false}
}
function choose(t:Ticket,key:keyof typeof actions){
  if(!canLeave())return
  reset()
  notice.value=''
  selected.value=t
  action.value=key
}
async function decide(){
  if(!selected.value||!action.value||!reason.value.trim()||busy.value)return
  error.value=''
  busy.value=true
  const id=selected.value.id,choice=action.value
  try{
    await send('/transfers/'+id+'/decision',{action:choice,reason:reason.value.trim()},life.signal)
  }catch(e){fail(e);return}
  finally{busy.value=false}
  reset()
  if(!life.signal.aborted)void load(1,'移交 #'+id+' 已'+actions[choice])
}
onMounted(()=>load())
onUnmounted(()=>life.abort())
</script>

<template>
<section class="panel transfers">
  <div class="heading">
    <h2>移交记录</h2>
    <div><ElButton :disabled="busy" @click="load(page)">刷新</ElButton>
      <ElButton :disabled="busy" @click="canLeave()&&emit('close')">返回档案</ElButton></div>
  </div>
  <div class="identity">
    <b>我的接收人编号 #{{user.id}}</b>
    <span v-for="a in areas.filter(x=>x.type==='building')" :key="a.id">{{a.name}} #{{a.id}}</span>
  </div>
  <p>仅显示本人发起或接收的移交，待接收的排在前面。发起后 7 天内有效。</p>
  <p v-if="notice" role="status">{{notice}}</p>
  <p v-if="!rows.length&&!error">{{busy?'读取中…':'暂无移交记录'}}</p>
  <article v-for="t in rows" :key="t.id">
    <div class="heading">
      <small>移交 #{{t.id}} · {{user.id===t.senderId?'发给 #'+t.receiverId:'来自 #'+t.senderId}} · {{new Date(t.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}}</small>
      <span class="badge" :class="{completed:t.state==='accepted',pending:t.state==='pending'}">{{states[t.state]}}</span>
    </div>
    <h3>{{t.name}} <small>档案 #{{t.personId}} · {{t.roles.map(r=>jobs[r]).join('、')}}</small></h3>
    <div class="route">{{t.source}} <span aria-label="转至">→</span> {{t.target}}</div>
    <p>发起原因　{{t.reason}}</p>
    <p v-if="t.decisionReason">处理意见　{{t.decisionReason}}</p>
    <form v-if="selected?.id===t.id&&action" @submit.prevent="decide">
      <p v-if="action==='accept'">接收后全部岗位改为 {{t.target}}，原楼栋权限同时移除。</p>
      <label>{{actions[action]}}意见<textarea v-model="reason" maxlength="500" required :disabled="busy"/></label>
      <ElButton :disabled="busy" @click="reset">取消</ElButton>
      <ElButton type="primary" native-type="submit" :disabled="!reason.trim()" :loading="busy">确认{{actions[action]}}</ElButton>
      <p v-if="error" role="alert" class="error">{{error}}</p>
    </form>
    <template v-else-if="t.state==='pending'">
      <ElButton v-if="t.senderId===user.id" :disabled="busy" @click="choose(t,'withdraw')">撤回移交</ElButton>
      <template v-else>
        <ElButton :disabled="busy" @click="choose(t,'reject')">拒绝</ElButton>
        <ElButton type="primary" :disabled="busy" @click="choose(t,'accept')">接收移交</ElButton>
      </template>
    </template>
  </article>
  <p v-if="error&&!selected" role="alert" class="error">{{error}}</p>
  <ElPagination v-if="total>size" :disabled="busy" layout="prev, pager, next" :pager-count="5"
    :total="total" :page-size="size" :current-page="page" @current-change="(n:number)=>load(n)"/>
</section>
</template>

<style scoped>
.transfers{padding:clamp(16px,3vw,32px);max-width:960px;margin:auto;overflow-wrap:anywhere}
.heading,.identity{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.heading{justify-content:space-between}
h2{margin:0;font-size:22px}
.identity,form{background:#f3f5f7;border-radius:14px;padding:16px;margin-top:16px}
.identity{font-size:14px;font-variant-numeric:tabular-nums}
p,small{color:var(--sub);line-height:1.6;font-weight:400}
article{border-top:1px solid var(--line);padding:20px 0}
h3{margin:10px 0}
h3 small{font-size:14px}
.route span{padding:0 6px;color:#08796d}
.pending{color:#864904;background:#fff3df}
form p{margin-top:0}
textarea{display:block;width:100%;min-height:76px;border:1px solid #ccd0d6;padding:10px;border-radius:10px;font:inherit;margin:8px 0 12px}
p[role=status]{color:#08796d}
p.error{color:#ad2323}
.el-pagination{justify-content:center}
@media(prefers-reduced-motion:no-preference){
  form{animation:reveal .2s ease-out}
  @keyframes reveal{from{opacity:0;transform:translateY(4px)}}
}
</style>
