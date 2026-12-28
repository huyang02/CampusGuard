<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef} from 'vue'
import {ElButton, ElInput, ElPagination} from 'element-plus'
import 'element-plus/es/components/pagination/style/css'
import {Search, Refresh} from '@element-plus/icons-vue'
import {request,HttpError,type User,type Area,type Page} from './api'
import {all,mutation} from './planning'
import PersonCreate from './PersonCreate.vue'
import PersonTransfers from './PersonTransfers.vue'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const canCreate=props.user.permissions.includes('campus:people:create')
const creating=ref(false),creator=ref<InstanceType<typeof PersonCreate>>()
const canTransfer=props.user.permissions.includes('campus:people:transfer')
const transfers=ref(false),transferPanel=ref<InstanceType<typeof PersonTransfers>>()
const canEdit=props.user.permissions.includes('campus:people:grant')
const canDisable=props.user.permissions.includes('campus:people:disable')
const canReview=props.user.permissions.includes('campus:binding:review')
const roles={inspector:'巡检员',worker:'整改员',student:'师生',admin:'管理员'}
const ordinary=['inspector','worker','student'] as const
const states={approved:'已审核',unbound:'待绑定',disabled:'已停用',rejected:'已驳回',pending:'待审核'}
type Grant={role:keyof typeof roles;areaId:string}
type Summary={id:string;name:string;number:string;binding:keyof typeof states}
type AreaLabels=Record<string,{label:string;type:string}>
type Person=Summary & {grants:Grant[];loginRole:string;editable:boolean;version:number;areaLabels:AreaLabels}
type Application={id:string;number:string;version:number;areaId:string;createdAt:string;candidate?:{id:string;name:string;version:number}}
type Impact={added:Grant[];removed:Grant[];tasks:string[];plans:string[];orders:string[]}
const people=shallowRef<Summary[]>([]),queue=shallowRef<Application[]>([])
const queueLabels=shallowRef<AreaLabels>({})
const areas=shallowRef<Area[]>([])
const areaOptions=computed(()=>{
  const names=new Map(areas.value.map(a=>[a.id,a.name]))
  return areas.value.map(a=>{
    const parent=a.parentId&&names.get(a.parentId)
    return {...a,label:parent?parent+' / '+a.name:a.name}
  })
})
const catalogNames=computed(()=>new Map(areaOptions.value.map(a=>[a.id,a.label])))
const reviewing=ref(false),editing=ref<'grant'|'disable'|'transfer'>(),busy=ref(false),saving=ref(false)
const active=shallowRef<Person>(),application=shallowRef<Application>(),impact=ref<Impact>()
const opening=ref(''),preparing=ref<'grant'|'create'|'transfers'>()
const retry=shallowRef<()=>void>()
const grants=ref<Grant[]>([])
const page=ref(1),total=ref(0),size=10
const search=ref(''),query=ref(''),error=ref(''),notice=ref(''),reason=ref('')
const decision=ref<'approve'|'reject'>(),verified=ref(false)
const moving=computed(()=>editing.value==='transfer')
const eligible=computed(()=>{
  const p=active.value
  return canTransfer&&p?.editable&&p.binding==='approved'&&p.grants.length>0&&p.grants.every(g=>g.areaId===p.grants[0].areaId)
    &&p.areaLabels[p.grants[0].areaId]?.type==='building'
})
const targetId=ref(''),receiverId=ref('')
type Preview={source:string;target:string;receiver:string;impact:Impact}
const preview=ref<Preview>()
const disabling=computed(()=>editing.value==='disable')
const blocked=computed(()=>!!impact.value && !!(impact.value.tasks.length+impact.value.orders.length+impact.value.plans.length))
const send=mutation()
let controller=new AbortController()
let detailRead:AbortController|undefined
defineExpose({cancel})
function areaName(id:string){
  return catalogNames.value.get(id)??active.value?.areaLabels[id]?.label??queueLabels.value[id]?.label??'#'+id
}
function clear(){
  areas.value=[]
  retry.value=undefined
  editing.value=undefined
  targetId.value=receiverId.value=''
  preview.value=undefined
  verified.value=false
  decision.value=undefined
  impact.value=undefined
  reason.value=error.value=''
  grants.value=[]
}
function issue(e:unknown){
  if(e instanceof HttpError){
    if(e.status===401||e.status===403){
      clear()
      active.value=application.value=undefined
      people.value=[];queue.value=[];queueLabels.value={}
      emit('expired',e.message)
    }
    error.value=e.message
  }else error.value=e instanceof Error&&e.name==='Error'?e.message:'请求未完成，请重试'
}
function cancel(){
  if(transfers.value&&!transferPanel.value?.canLeave())return false
  if(saving.value||creating.value&&!creator.value?.canLeave())return false
  creating.value=false
  if((editing.value||decision.value||reason.value)&&!confirm('放弃未保存的修改？'))return false
  clear()
  return true
}
async function select(id:string){
  if(opening.value===id||saving.value||preparing.value)return
  if((editing.value&&active.value?.id===id)||application.value?.id===id)return
  if(!cancel())return
  detailRead?.abort()
  active.value=application.value=undefined
  if(reviewing.value){application.value=queue.value.find(b=>b.id===id);return}
  opening.value=id
  detailRead=new AbortController()
  const {signal}=detailRead
  try{
    const person=await request<Person>('/people/'+id+'?withAreas=true',{signal})
    if(!signal.aborted)active.value=person
  }catch(e){
    if(!signal.aborted){
      retry.value=()=>void select(id)
      issue(e)
    }
  }finally{if(!signal.aborted)opening.value=''}
}
async function load(n=1,tab=reviewing.value,keep='',message='',term=query.value){
  if(busy.value||saving.value)return
  if(transfers.value)clear() // The transfer panel already checked canLeave before emitting close.
  else if(!cancel())return
  controller.abort()
  detailRead?.abort()
  opening.value=''
  controller=new AbortController()
  const {signal}=controller
  busy.value=true
  // Only replace an existing result once the requested filter or page succeeds.
  // After a confirmed write or returning from a transfer the previous list is obsolete.
  if(message||transfers.value){
    people.value=[];queue.value=[];total.value=0;queueLabels.value={}
    transfers.value=false
  }
  active.value=application.value=undefined
  notice.value=message
  const params=new URLSearchParams({page:String(n),size:String(size)})
  if(!tab&&term)params.set('search',term)
  try{
    const data=tab?await request<Page<Application>&{areaLabels:AreaLabels}>('/bindings?withAreas=true&'+params,{signal})
      :await request<Page<Summary>>('/people?'+params,{signal})
    if(signal.aborted)return
    if(n>1&&!data.items.length){
      busy.value=false
      void load(Math.max(1,Math.min(n-1,Math.ceil(data.total/size))),tab,'',message,term)
      return
    }
    page.value=n
    reviewing.value=tab
    if(!tab)query.value=term
    total.value=data.total
    if('areaLabels' in data){
      people.value=[]
      queue.value=data.items
      queueLabels.value=data.areaLabels
    }else{
      queue.value=[];queueLabels.value={}
      people.value=data.items
    }
    if(data.items.length)void select(data.items.find(item=>item.id===keep)?.id||data.items[0].id)
  }catch(e){
    if(!signal.aborted){
      retry.value=()=>void load(n,tab,keep,message,term)
      issue(e)
    }
  }
  finally{if(!signal.aborted)busy.value=false}
}
function created(id:string){
  creating.value=false
  search.value=query.value=id
  void load(1,false,id,'已建档 #'+id+'，等待本人微信申请绑定')
}
async function prepare(mode:'grant'|'create'|'transfers'){
  if(busy.value||saving.value||preparing.value||!cancel())return
  detailRead?.abort()
  opening.value=''
  preparing.value=mode
  busy.value=true
  const {signal}=controller
  try{
    const result=await all<Area>('/areas',signal)
    if(signal.aborted)return
    areas.value=result
    if(mode==='create')creating.value=true
    else if(mode==='transfers')transfers.value=true
    else edit('grant')
  }catch(e){
    if(!signal.aborted){
      retry.value=()=>void prepare(mode)
      issue(e)
    }
  }finally{preparing.value=undefined;busy.value=false}
}
function edit(mode:'grant'|'disable'|'transfer'){
  if(mode!=='grant')clear()
  notice.value=''
  editing.value=mode
  grants.value=active.value!.grants.map(g=>({...g}))
}
function append(){
  const role=active.value!.loginRole as Grant['role']||'inspector'
  grants.value.push({role,areaId:active.value?.binding==='unbound'?grants.value[0]?.areaId||'':''})
}
function syncArea(areaId:string){
  if(active.value?.binding==='unbound')for(const g of grants.value)g.areaId=areaId
}
async function submit(){
  if(saving.value||!reason.value.trim())return
  saving.value=true
  error.value=notice.value=''
  const {signal}=controller
  let done=''
  try{
    if(reviewing.value&&application.value&&decision.value){
      const a=application.value
      const approve=decision.value==='approve'
      if(approve&&(!verified.value||!a.candidate))return
      await send('/bindings/'+a.id+'/review',{version:a.version,decision:decision.value,reason:reason.value.trim(),
        ...(approve?{candidateId:a.candidate!.id,candidateVersion:a.candidate!.version}:{})},signal)
      done='申请 #'+a.id+(approve?' 已通过，申请人可重新登录微信':' 已驳回')
    }else if(active.value&&editing.value){
      const p=active.value
      const data={version:p.version,reason:reason.value.trim(),...(moving.value?
        {targetId:targetId.value.trim(),receiverId:receiverId.value.trim()}:disabling.value?{}:{grants:grants.value})}
      const base='/people/'+p.id
      if(!impact.value){
        if(moving.value){
          preview.value=await send<Preview>(base+'/transfer-preview',data,signal)
          impact.value=preview.value.impact
          return
        }
        impact.value=await send<Impact>(base+(disabling.value?'/disable-preview':'/preview'),data,signal)
        return
      }
      if(blocked.value||((moving.value||disabling.value)&&!verified.value))return
      if(moving.value){
        const result=await send<{id:string}>(base+'/transfers',data,signal)
        done='移交 #'+result.id+' 已发起，接收前岗位与辖区保持不变'
        return
      }
      await send(base+(disabling.value?'/disable':'/grants'),data,signal)
      done=disabling.value?'已停用 '+p.name+'，原会话已失效':'已更新 '+p.name+' 的岗位与辖区'
    }
  }catch(e){if(!signal.aborted)issue(e)}
  finally{
    saving.value=false
    if(done&&!signal.aborted){
      clear()
      void load(page.value,reviewing.value,active.value?.id,done)
    }
  }
}
onMounted(()=>load())
onUnmounted(()=>{controller.abort();detailRead?.abort()})
</script>

<template>
<main class="shell personnel">
  <div class="titlebar">
    <div><h1>人员与授权</h1><p>{{user.grants.map(a=>a.areaName).join('、')}}</p></div>
    <div v-if="!creating&&!transfers" class="actions">
      <ElButton :icon="Refresh" :disabled="busy||saving" @click="load(page,reviewing,active?.id||application?.id||opening)">刷新</ElButton>
      <ElButton v-if="canCreate" type="primary" :loading="preparing==='create'" :disabled="busy||saving" @click="prepare('create')">新建档案</ElButton>
    </div>
  </div>
  <PersonTransfers v-if="transfers" ref="transferPanel" :user="user" :areas="areas"
    @close="load(page,false,active?.id)" @expired="emit('expired',$event)"/>
  <PersonCreate v-else-if="creating" ref="creator" :areas="areas" :area-name="areaName"
    @created="created" @close="cancel" @expired="emit('expired',$event)"/>
  <template v-else>
  <div class="panel bar">
    <nav>
      <button :aria-pressed="!reviewing" :disabled="busy||saving" @click="load(1,false)">人员档案</button>
      <button v-if="canTransfer" :disabled="busy||saving" @click="prepare('transfers')">移交记录</button>
      <button v-if="canReview" :aria-pressed="reviewing" :disabled="busy||saving" @click="load(1,true)">绑定审核</button>
    </nav>
    <form v-if="!reviewing" class="actions" @submit.prevent="load(1,false,'','',search.trim())">
      <ElInput v-model="search" placeholder="姓名或档案编号" :prefix-icon="Search" maxlength="80" :disabled="saving" clearable/>
      <ElButton native-type="submit" :disabled="busy||saving">查询</ElButton>
    </form>
  </div>
  <p v-if="notice" class="result" role="status">{{notice}}</p>
  <div class="columns">
    <section class="panel directory" aria-label="人员列表">
      <div class="bar"><b>{{reviewing?'待核验的微信申请':'辖区人员'}}</b><span>共 {{total}} {{reviewing?'条':'人'}}</span></div>
      <p v-if="!total" class="notice">{{busy?'读取中…':error?'读取失败':reviewing?'暂无待审核申请':'没有匹配的人员'}}</p>
      <button v-for="p in people" :key="p.id" :disabled="busy||saving" :aria-pressed="(opening||active?.id)===p.id" @click="select(p.id)">
        <span class="badge" :class="{completed:p.binding==='approved'}">{{states[p.binding]}}</span>
        <b>{{p.name}}</b><small>档案 #{{p.id}}　{{p.number}}</small>
      </button>
      <button v-for="a in queue" :key="a.id" :disabled="busy||saving" :aria-pressed="application?.id===a.id" @click="select(a.id)">
        <span class="badge" :class="a.candidate?'completed':'late'">{{a.candidate?'已匹配':'需核实'}}</span>
        <b>{{a.candidate?.name||'申请 #'+a.id}}</b><small>{{a.number}} · {{areaName(a.areaId)}}</small>
      </button>
      <ElPagination v-if="total>size" layout="prev, pager, next" :pager-count="5" :disabled="busy||saving" :total="total"
        :page-size="size" :current-page="page" @current-change="(n:number)=>load(n)"/>
    </section>
    <section class="panel profile" aria-label="档案详情">
      <p v-if="preparing" class="notice">正在读取可选区域…</p>
      <p v-else-if="busy||opening" class="notice">正在核对档案…</p>
      <template v-else-if="active">
        <small>档案 #{{active.id}}　·　{{active.number}}</small>
        <h2>{{active.name}}</h2>
        <p v-if="active.binding==='disabled'" class="error">账号已停用，无法登录。以下岗位仅供回查。</p>
        <p v-else-if="!active.editable">受保护或跨辖区档案，仅展示本辖区的岗位。</p>
        <p v-if="active.loginRole&&active.editable">独立学号账号，调整范围时须保留原登录岗位。</p>
        <h3>岗位与辖区</h3>
        <div class="pair" v-for="g in active.grants" :key="g.role+g.areaId">
          <b>{{roles[g.role]}}</b><span>{{areaName(g.areaId)}}</span>
        </div>
        <ElButton v-if="active.editable&&canEdit&&!editing" type="primary" @click="prepare('grant')">调整授权</ElButton>
        <ElButton v-if="eligible&&!editing" @click="edit('transfer')">跨区移交</ElButton>
        <ElButton v-if="active.editable&&canDisable&&!editing" type="danger" plain @click="edit('disable')">停用账号</ElButton>
        <form v-if="editing" @submit.prevent="submit">
          <p v-if="disabling" class="warning">停用后将立即结束当前登录，禁止再次登录。档案和业务记录保留，当前页面无法恢复账号。</p>
          <fieldset v-if="moving&&!impact" :disabled="saving">
            <legend>移交到另一栋楼</legend>
            <p>请接收人在「移交记录」查看并提供两个编号。7 天内接收后，全部岗位一起转入新楼栋。</p>
            <div class="destination">
              <label>接收人编号<input v-model="receiverId" inputmode="numeric" required pattern="[1-9][0-9]{0,18}" maxlength="19"></label>
              <label>接收楼栋编号<input v-model="targetId" inputmode="numeric" required pattern="[1-9][0-9]{0,18}" maxlength="19"></label>
            </div>
          </fieldset>
          <fieldset v-if="!impact&&!disabling&&!moving" :disabled="saving">
            <legend>调整后的岗位</legend>
            <p v-if="active.binding==='unbound'">待绑定档案的岗位共用同一个校区或楼栋，修改区域会同步到全部岗位。</p>
            <div v-for="(g,i) in grants" :key="i" class="pair">
              <select v-model="g.role" :disabled="!!active.loginRole" aria-label="岗位">
                <option v-for="r in ordinary" :key="r" :value="r">{{roles[r]}}</option>
              </select>
              <select v-model="g.areaId" required aria-label="辖区" @change="syncArea(g.areaId)"><option value="" disabled>选择辖区</option>
                <option v-for="a in areaOptions" :key="a.id" :value="a.id" :disabled="active.binding==='unbound'&&a.type==='floor'">{{a.label}}</option>
              </select>
              <ElButton text @click="grants.splice(i,1)">移除</ElButton>
            </div>
            <ElButton :disabled="grants.length>=100" @click="append">添加岗位与辖区</ElButton>
          </fieldset>
          <div v-if="impact" class="impact" :class="{warning:disabling||blocked}">
            <template v-if="moving&&preview">
              <h3>{{preview.source}} → {{preview.target}}</h3>
              <p>接收人 {{preview.receiver}} #{{receiverId}}　·　楼栋 #{{targetId}}</p>
              <p>保留岗位　{{active.grants.map(g=>roles[g.role]).join('、')}}</p>
            </template>
            <h3 v-else>{{disabling?'停用影响':'变更预览'}}</h3>
            <p v-for="g in impact.added" :key="'a'+g.role+g.areaId">新增　{{roles[g.role]}} · {{areaName(g.areaId)}}</p>
            <p v-for="g in moving?[]:impact.removed" :key="'r'+g.role+g.areaId">{{disabling?'失效':'移除'}}　{{roles[g.role]}} · {{areaName(g.areaId)}}</p>
            <div v-if="blocked" class="error">
              <b>请先处理以下事项后重新核对</b>
              <p v-if="impact.tasks.length">请完成或移交未完成班次 #{{impact.tasks.join('、#')}}</p>
              <p v-if="impact.plans.length">请暂停启用中计划 #{{impact.plans.join('、#')}}</p>
              <p v-if="impact.orders.length">请处理或转派工单 #{{impact.orders.join('、#')}}</p>
            </div>
            <p v-else>没有需要先移交的任务、计划或工单。</p>
          </div>
          <label>{{moving?'移交原因':disabling?'停用原因':'变更原因'}}<textarea required maxlength="500" v-model="reason" :readonly="!!impact||saving"/></label>
          <label v-if="moving&&impact&&!blocked"><input type="checkbox" v-model="verified" :disabled="saving"> 已核对 {{active.name}} 的移交楼栋和接收人</label>
          <label v-if="disabling&&impact&&!blocked"><input type="checkbox" v-model="verified" :disabled="saving"> 已核对并确认停用 {{active.name}}（档案 #{{active.id}}）</label>
          <div class="actions">
            <ElButton :disabled="saving" @click="clear">取消</ElButton>
            <ElButton v-if="impact" :disabled="saving" @click="impact=undefined;verified=false;error=''">返回修改</ElButton>
            <ElButton :type="disabling&&impact?'danger':'primary'" native-type="submit" :loading="saving"
              :disabled="!grants.length||!reason.trim()||blocked||((disabling||moving)&&!!impact&&!verified)">
              {{moving?(impact?'确认发起':'核对移交'):disabling?(impact?'确认停用':'检查停用影响'):(impact?'确认保存':'预览变更')}}
            </ElButton>
          </div>
        </form>
      </template>
      <form v-else-if="application" @submit.prevent="submit">
        <small>微信申请 #{{application.id}}　·　{{new Date(application.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}}</small>
        <h2>{{application.candidate?.name||'未匹配可绑定的档案'}}</h2>
        <p>{{application.number}}　·　{{areaName(application.areaId)}}</p>
        <p v-if="application.candidate">候选档案 #{{application.candidate.id}}，请当面核对校园证件与申请人。</p>
        <p v-else>请核实人员编号和所属区域。已绑定、管理员及跨区档案不能直接通过。</p>
        <fieldset :disabled="saving">
          <legend>审核结论</legend>
          <label><input type="radio" value="approve" v-model="decision" :disabled="!application.candidate"> 通过绑定</label>
          <label><input type="radio" value="reject" v-model="decision"> 驳回申请</label>
          <label v-if="decision==='approve'"><input type="checkbox" v-model="verified" required> 已核验本人证件和匹配档案</label>
          <label>审核意见<textarea v-model="reason" required maxlength="500"/></label>
        </fieldset>
        <ElButton type="primary" native-type="submit" :loading="saving" :disabled="!decision||!reason.trim()||(decision==='approve'&&!verified)">确认审核</ElButton>
      </form>
      <p v-else-if="!error" class="notice">{{reviewing?'选中申请后核对候选档案':'选中人员后查看岗位与辖区'}}</p>
      <p v-if="error" class="error" role="alert">{{error}} <ElButton v-if="retry" @click="retry()">重试</ElButton></p>
    </section>
  </div>
  </template>
</main>
</template>

<style scoped>
.columns{margin-top:16px;display:grid;gap:16px;grid-template-columns:minmax(310px,36%) minmax(0,1fr);align-items:start}
nav,.actions,.pair{display:flex;align-items:center;gap:8px}
.bar>.actions{width:min(100%,360px);flex-wrap:nowrap}
.bar>.actions .el-input{min-width:0;flex:1}
nav{background:#f2f3f5;border-radius:22px;padding:4px}
nav button,.directory>button{font:inherit;cursor:pointer;color:inherit;background:none;border:0}
nav button{border-radius:18px;padding:7px 16px}
nav button[aria-pressed=true]{background:#222327;color:white}
.directory{overflow:hidden}
.directory>button{display:block;text-align:left;width:100%;padding:13px 22px;border-top:1px solid var(--line);overflow-wrap:anywhere;transition:background .16s}
.directory>button:hover{background:#f9fafb}
.directory>button[aria-pressed=true]{background:#f1f4f8;box-shadow:inset 4px 0 #272931}
.directory small{display:block;margin-top:4px}
.badge{float:right}
.el-pagination{justify-content:center;margin:14px 0}
.profile{padding:24px;overflow-wrap:anywhere}
.profile h2{font-size:24px;margin:8px 0}
h3,legend,label{font-size:14px;font-weight:600}
.profile h3,fieldset{margin:20px 0 8px}
.pair{padding:10px 0;border-top:1px solid var(--line);flex-wrap:wrap}
.pair span{color:var(--sub)}
.profile>.el-button,form>.el-button{margin-top:12px}
fieldset{min-width:0;border:0;padding:0}
legend{padding:0 0 10px}
label{display:block;margin-top:16px}
.destination{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr))}
.destination input{display:block;margin-top:8px;width:100%}
nav{flex-wrap:wrap}
select,textarea,.destination input{font:inherit;color:inherit;background:white;min-width:0;border-radius:10px;border:1px solid #ccd0d6;padding:10px}
select:nth-child(2){flex:1}
textarea{margin-top:8px;display:block;width:100%;min-height:80px;resize:vertical}
.impact,.result{margin-top:12px;padding:12px 18px;border-radius:14px;background:#eef7f1}
.warning{background:#fff4eb;color:#893811;border-radius:12px;padding:12px 16px;line-height:1.6}
.impact h3{margin-top:0}
.profile .actions{flex-wrap:wrap;justify-content:flex-end;margin-top:16px}
.actions .el-button+.el-button{margin-left:0}
.notice{padding:0 18px}
@media(max-width:800px){
  .columns{grid-template-columns:1fr}
  .profile{padding:16px}
  nav button{padding:7px 8px}
  .profile>.el-button+.el-button{margin-left:4px}
  .profile>.el-button{padding:8px 10px}
  .directory>button{padding:10px 14px}
  .directory{max-height:320px;overflow:auto}
  .actions{min-width:0}
}
</style>
