export const phases={unassigned:'待派单',assigned:'整改中',review:'待复查',closed:'已关闭',void:'已作废'}
export const events:Record<string,string>={create:'工单创建',assign:'派单',transfer:'转派',link:'关联上报',
  submit:'提交整改',return:'退回整改',approve:'复查通过',merge:'合并工单',merged:'并入工单',void:'作废',review:'复查'}
const categories:Record<string,string>={passage:'通道占用',light:'照明故障',fire:'消防安全',other:'其他隐患'}
export const category=(name:string)=>Object.hasOwn(categories,name)?categories[name]:name
export type Stage=keyof typeof phases
export type Order={
  id:string;code:string;version:number;category:string;pointName:string;status:Stage
  assigneeId?:string;assigneeName?:string;dueAt?:string;priority?:'regular'|'priority';overdue:boolean
  actions:('assign'|'transfer'|'review'|'merge'|'void')[];originalNote?:string;originalTime?:string
}
type Evidence={id:string;note:string;fileIds:string[]}
export type OrderDetail=Order & {
  sources:(Evidence & {createdAt:string})[]
  rounds:(Evidence & {roundNo:number;workerId:string;workerName:string;submittedAt:string;reviewedAt?:string;decision?:'approve'|'return';reason?:string})[]
  events:{id:string;at:string;actor:string;action:string;reason?:string;oldAssigneeName?:string;assigneeName?:string;sourceCode?:string;targetCode?:string}[]
}
const fmt=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export const time=(s:string)=>fmt.format(new Date(s))
export const priority=(o:Order)=>o.priority==='priority'?'优先':o.priority==='regular'?'常规':'未设置'
