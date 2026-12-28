<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {ElButton,ElIcon,ElInput} from 'element-plus'
import {Refresh,Search,Close,Picture,ArrowRight,Location,MessageBox} from '@element-plus/icons-vue'
import {request,HttpError,trackedFetch,type User,type Page} from './api'
import {all,mutation} from './planning'
import './intake.css'

const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const decide=props.user.permissions.includes('campus:report:decide')
const evidence=props.user.permissions.includes('campus:report:evidence')
const states={pending:'待受理',linked:'已受理',invalid:'已驳回',withdrawn:'已撤回'}
const phases={unassigned:'待派单',assigned:'整改中',review:'待复查',closed:'已关闭',void:'已作废'}
const labels={accept:'受理建单',link:'关联工单',reject:'驳回上报'}
type Action=keyof typeof labels
type Status=keyof typeof states
type Report={id:string;version:number;category:string;source:string;pointName:string;status:Status;note:string;
  createdAt:string;fileIds:string[];orderCode?:string;orderStatus?:keyof typeof phases;reason?:string;decidedAt?:string}
type Candidate={id:string;code:string;status:keyof typeof phases;version:number;originalNote?:string;createdAt:string}
const fmt=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const time=(s:string)=>fmt.format(new Date(s))
const category=(s:string)=>({passage:'通道占用',light:'照明故障',fire:'消防安全',other:'其他'} as Record<string,string>)[s]||s
const status=ref<Status|''>('pending'),query=ref(''),search=ref(''),page=ref(1),total=ref(0)
const rows=ref<Report[]>([]),report=ref<Report>(),orders=ref<Candidate[]>([])
const loading=ref(false),saving=ref(false),error=ref(''),notice=ref(''),conflict=ref(false)
const action=ref<Action>(),reason=ref(''),chosen=ref(''),preview=ref(false)
const order=computed(()=>orders.value.find(x=>x.id===chosen.value))
const busy=computed(()=>saving.value||loading.value)
const photos=ref<Record<string,string>>({}),viewer=ref<HTMLDialogElement>(),zoom=ref('')
const send=mutation(),size=8
let ctrl=new AbortController()
function clearReport(){
  ctrl.abort()
  ctrl=new AbortController()
  viewer.value?.close()
  zoom.value=''
  Object.values(photos.value).forEach(url=>URL.revokeObjectURL(url))
  photos.value={}
  report.value=undefined
  orders.value=[]
  action.value=undefined
  reason.value=chosen.value=error.value=''
  conflict.value=preview.value=false
}
function fail(e:unknown){
  if(e instanceof HttpError){
    if([401,403].includes(e.status)){clearReport();rows.value=[];emit('expired',e.message);return}
    if(e.status===409)conflict.value=true
    error.value=e.message
  }else error.value=e instanceof Error&&e.name==='Error'?e.message:'加载失败，请重试'
}
async function image(id:string,file:string,signal:AbortSignal){
  delete photos.value[file]
  try{
    const response=await trackedFetch('/api/admin/v1/reports/'+id+'/files/'+file,{cache:'no-store',
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])})
    if(signal.aborted)return
    if([401,403].includes(response.status)){fail(new HttpError(response.status,'证据访问权限已变化，请重新登录'));return}
    if(!response.ok)throw Error()
    const blob=await response.blob()
    if(!['image/png','image/jpeg'].includes(blob.type))throw Error()
    if(!signal.aborted)photos.value[file]=URL.createObjectURL(blob)
  }catch{if(!signal.aborted)photos.value[file]=''}
}
function openImage(file:string){
  zoom.value=photos.value[file]
  viewer.value?.showModal()
}
function cancel(){
  return !saving.value&&(!(preview.value||reason.value||chosen.value)||confirm('离开后将丢弃本次未提交的处理意见，继续吗？'))
}
defineExpose({cancel})
async function load(filter=status.value,n=page.value,id=query.value,selected='',message=''):Promise<void>{
  if(busy.value||(!message&&!cancel()))return
  clearReport()
  const signal=ctrl.signal
  status.value=filter
  page.value=n
  query.value=search.value=id
  notice.value=message
  loading.value=true
  try{
    const params=new URLSearchParams({page:String(n),size:String(size)})
    if(id)params.set('id',id)
    if(filter)params.set('status',filter)
    const data=await request<Page<Report>>('/reports?'+params,{signal})
    if(signal.aborted)return
    rows.value=data.items
    total.value=data.total
    if(!data.items.length&&n>1){
      loading.value=false
      return load(filter,1,id,'',message)
    }
    const row=data.items.find(r=>r.id===selected)||data.items[0]
    if(!row)return
    const path='/reports/'+row.id
    const item=await request<Report>(path,{signal})
    const choices=decide&&item.status==='pending'?await all<Candidate>(path+'/candidates',signal):[]
    if(signal.aborted)return
    report.value=item
    orders.value=choices
    if(evidence)for(const file of item.fileIds)void image(item.id,file,signal)
  }catch(e){if(!signal.aborted){rows.value=[];total.value=0;fail(e)}}
  finally{if(!signal.aborted)loading.value=false}
}
function find(){
  const id=search.value.trim().replace(/^#/,'')
  if(id&&!/^[1-9]\d{0,18}$/.test(id)){error.value='请输入有效上报编号';return}
  void load(id?'':status.value,1,id)
}
function choose(k:Action){
  if(action.value!==k){
    if(reason.value&&!confirm('切换操作将清空已填的原因，继续吗？'))return
    chosen.value=reason.value=error.value=''
    action.value=k
  }
}
function selectOrder(id:string){
  choose('link')
  if(action.value==='link')chosen.value=id
}
async function submit(){
  const item=report.value,k=action.value
  if(!item||!k||busy.value||conflict.value)return
  if(k==='link'&&!order.value){error.value='请选择要关联的工单';return}
  if(k!=='accept'&&!reason.value.trim()){error.value='请填写具体原因';return}
  error.value=''
  if(!preview.value){preview.value=true;return}
  const signal=ctrl.signal
  saving.value=true
  try{
    const body={version:item.version,...(k==='accept'?{}:{reason:reason.value.trim()}),
      ...(k==='link'?{orderId:order.value!.id,orderVersion:order.value!.version}:{})}
    const response=await send<{code?:string}>('/reports/'+item.id+'/'+k,body,signal)
    if(signal.aborted)return
    const code=response.code||order.value?.code
    saving.value=false
    await load('',1,item.id,item.id,'上报 #'+item.id+' 已处理'+(code?' · 工单 '+code:' · 已驳回'))
  }catch(e){if(!signal.aborted)fail(e)}
  finally{saving.value=false}
}
function retry(file:string){if(report.value)void image(report.value.id,file,ctrl.signal)}
onMounted(()=>load())
onUnmounted(clearReport)
</script>

<template>
<main class="shell intake">
  <div class="titlebar">
    <div><h1>上报受理</h1><p>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <ElButton :icon="Refresh" :disabled="busy" @click="load(status,page,query,report?.id)">刷新</ElButton>
  </div>
  <div class="panel bar filters">
    <nav aria-label="受理状态">
      <button v-for="(label,key) in states" :key="key" :aria-pressed="status===key" :disabled="busy" @click="load(key,1,'')">{{label}}</button>
      <button :aria-pressed="!status" :disabled="busy" @click="load('',1,'')">全部</button>
    </nav>
    <form @submit.prevent="find">
      <ElInput v-model="search" :prefix-icon="Search" inputmode="numeric" placeholder="上报编号 · 跨状态查询" aria-label="上报编号" clearable :disabled="busy" @clear="load('',1,'')"/>
      <ElButton native-type="submit" :disabled="busy">查询</ElButton>
    </form>
  </div>
  <div v-if="notice" class="receipt" role="status">{{notice}}<button @click="load('pending',1,'')" :disabled="busy">继续受理 <ElIcon><ArrowRight/></ElIcon></button></div>
  <p v-if="error&&!report" class="error" role="alert">{{error}}</p>
  <div v-if="!rows.length" class="panel blank">
    <ElIcon><MessageBox/></ElIcon><h2>{{loading?'读取中…':error?'暂时无法显示上报':query?'未找到这条上报':status==='pending'?'暂无待受理上报':'暂无相关上报'}}</h2>
    <p v-if="!loading&&!error">可切换状态或按编号查看辖区内的记录</p>
  </div>
  <div v-else class="desk">
    <section class="panel queue">
      <div class="bar"><h2>上报记录</h2><span>共 {{total}} 条</span></div>
      <button v-for="r in rows" :key="r.id" :aria-pressed="report?.id===r.id" :disabled="busy" @click="load(status,page,query,r.id)">
        <small>#{{r.id}}　{{time(r.createdAt)}}<span>{{states[r.status]}}</span></small>
        <b>{{r.note}}</b><p>{{r.pointName}}</p>
      </button>
      <div class="bar" v-if="total>size">
        <ElButton :disabled="busy||page===1" @click="load(status,page-1)">上一页</ElButton>
        {{page}} / {{Math.ceil(total/size)}}
        <ElButton :disabled="busy||page*size>=total" @click="load(status,page+1)">下一页</ElButton>
      </div>
    </section>
    <div v-if="loading" class="panel blank">正在核对现场资料…</div>
    <template v-else-if="report">
      <article class="panel original">
        <div class="report-meta"><span>{{report.source==='student'?'师生上报':'巡检异常'}} · #{{report.id}}</span><strong>{{states[report.status]}}</strong></div>
        <h2>{{category(report.category)}}</h2>
        <p><ElIcon><Location/></ElIcon> {{report.pointName}}</p>
        <small>{{time(report.createdAt)}} 提交</small>
        <div class="statement">{{report.note}}</div>
        <h3>现场照片 · {{report.fileIds.length}}</h3>
        <p v-if="!evidence">当前账号没有证据查看权限</p>
        <div v-else class="proofs">
          <template v-for="(file,index) in report.fileIds" :key="file">
            <button v-if="photos[file]" @click="openImage(file)"><img :src="photos[file]" :alt="'现场照片 '+(index+1)"/></button>
            <button v-else-if="photos[file]===''" @click="retry(file)"><ElIcon><Picture/></ElIcon> 加载失败，重试</button>
            <span v-else>加载中…</span>
          </template>
        </div>
      </article>
      <section class="panel decision">
        <template v-if="report.status!=='pending'">
          <h2>处理结果</h2>
          <h3>{{states[report.status]}}</h3>
          <p v-if="report.orderCode">{{report.orderCode}} · {{report.orderStatus&&phases[report.orderStatus]}}</p>
          <p v-if="report.reason">{{report.reason}}</p>
          <small v-if="report.decidedAt">{{time(report.decidedAt)}}</small>
        </template>
        <template v-else-if="!decide"><h2>等待受理</h2><p>当前账号仅可查阅上报</p></template>
        <form v-else @submit.prevent="submit">
          <h2>{{preview?'核对处理结论':'处理上报'}}</h2>
          <template v-if="!preview">
            <p>同点位、同类别 · {{orders.length}} 个未结工单</p>
            <div class="matches" v-if="orders.length">
              <button v-for="o in orders" :key="o.id" type="button" :aria-pressed="chosen===o.id" @click="selectOrder(o.id)">
                <b>{{o.code}}</b> · {{phases[o.status]}}
                <p>{{o.originalNote||'暂无原始描述'}}</p><small>{{time(o.createdAt)}}</small>
              </button>
            </div>
            <div class="options">
              <button v-for="(text,k) in labels" :key="k" type="button" :aria-pressed="action===k" :disabled="k==='link'&&!orders.length" @click="choose(k)">{{text}}</button>
            </div>
            <p v-if="action==='accept'">将新建待派工单。请先确认没有重复隐患。</p>
            <label v-if="action&&action!=='accept'">{{action==='link'?'关联原因':'驳回原因 · 上报人可见'}}
              <textarea v-model="reason" maxlength="500" rows="3" required placeholder="请说明核查依据"></textarea>
            </label>
          </template>
          <template v-else-if="action">
            <h3>{{labels[action]}} · #{{report.id}}</h3>
            <p>{{report.pointName}}</p>
            <div class="statement">{{order?order.code+' · '+(order.originalNote||''):action==='accept'?'创建一张待派工单':'将原因反馈给上报人'}}</div>
            <p v-if="reason">{{reason}}</p>
          </template>
          <p v-if="error" class="error" role="alert">{{error}}</p>
          <ElButton v-if="conflict" class="commit" @click="load('',1,report.id)">重读上报</ElButton>
          <div v-else class="commit">
            <ElButton v-if="preview" @click="preview=false;error=''" :disabled="saving">返回修改</ElButton>
            <ElButton type="primary" native-type="submit" :loading="saving" :disabled="!action||(action==='link'&&!chosen)">{{preview&&action?'确认'+labels[action]:'核对结论'}}</ElButton>
          </div>
        </form>
        <p v-if="error&&(report.status!=='pending'||!decide)" class="error" role="alert">{{error}}</p>
      </section>
    </template>
  </div>
  <dialog ref="viewer" class="photo-viewer" aria-label="现场照片预览" @click.self="viewer?.close()" @close="zoom=''">
    <ElButton circle :icon="Close" aria-label="关闭预览" @click="viewer?.close()"/>
    <img v-if="zoom" :src="zoom" alt="现场照片原图"/>
  </dialog>
</main>
</template>
