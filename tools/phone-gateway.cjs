const http=require('node:http')
const {timingSafeEqual}=require('node:crypto')

const read=/^\/api\/v1\/(?:me(?:\/security)?|sessions\/status|areas|points|assignees|bindings\/organizations|tasks(?:\/\d+)?|inspections\/\d+|subscriptions(?:\/\d+)?|notices|statistics\/(?:overview|details)|orders(?:\/(?:map|\d+))?|reports(?:\/\d+)?|attachments\/\d+(?:\/image\/[a-f0-9-]{36})?)$/
const write=/^\/api\/v1\/(?:sessions\/(?:wechat|student|resume|recover|logout|confirm|cancel|revoke-others)|accounts\/reset-code|me\/password|bindings|subscriptions|notices\/read|task-points\/\d+\/(?:verify|submit|block|transfer|makeup)|attachments|orders\/\d+\/(?:assign|transfer|merge|void|rounds)|rounds\/\d+\/review|reports(?:\/\d+\/(?:accept|link|reject|withdraw))?)$/

function gateway(config,port=8080){
  const local='http://127.0.0.1:'+port
  const secret=Buffer.from(config.access)
  return http.createServer({requestTimeout:105000,headersTimeout:10000},(req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    const fail=(status,code)=>{
      if(res.headersSent)return res.destroy()
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify({code}))
    }
    if(req.headers['x-forwarded-proto']!=='https'||!config.origin||Date.now()>=config.until||req.headers.host!==config.origin.slice(8))return fail(403,'PREVIEW_REQUIRED')
    if(req.url==='/'&&req.method==='GET'){
      res.setHeader('Content-Type','text/plain')
      return res.end('CampusGuard')
    }
    const token=Buffer.from(req.headers['x-campus-preview']||'')
    if(token.length!==secret.length||!timingSafeEqual(token,secret))return fail(403,'PREVIEW_REQUIRED')
    const path=req.url.split('?')[0]
    if(!(req.method==='GET'&&read.test(path)||req.method==='POST'&&write.test(path)))return fail(404,'NOT_FOUND')
    // Only forward explicit HTTP fields to a fixed loopback listener.
    const headers={}
    for(const field of ['content-type','content-length','authorization']){
      if(req.headers[field])headers[field]=req.headers[field]
    }
    if(req.method==='POST'){
      if(!headers['content-length'])return fail(411,'LENGTH_REQUIRED')
      if(Number(headers['content-length'])>(path==='/api/v1/attachments'?6*1024*1024:512*1024))return fail(413,'TOO_LARGE')
    }
    const upstream=http.request({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers,timeout:30000},reply=>{
      if(reply.statusCode>=300&&reply.statusCode<400){
        reply.resume()
        return fail(502,'UNEXPECTED_REDIRECT')
      }
      reply.on('error',()=>fail(502,'BACKEND_UNAVAILABLE'))
      res.statusCode=reply.statusCode
      const trace=reply.headers['x-trace-id']
      if(typeof trace==='string'&&/^[0-9a-f]{32}$/.test(trace))res.setHeader('X-Trace-Id',trace)
      res.setHeader('Content-Type',reply.headers['content-type']||'application/octet-stream')
      const photo=path.match(/^\/api\/v1\/attachments\/(\d+)$/)
      if(!photo||reply.statusCode!==200)return reply.pipe(res)
      // Rewrite only server-issued preview tickets for this attachment.
      let body=''
      reply.setEncoding('utf8')
      reply.on('data',part=>{body+=part;if(body.length>8192)reply.destroy(new Error('Invalid preview metadata'))})
      reply.on('end',()=>{
        try{
          const data=JSON.parse(body)
          const prefix=local+path+'/image/'
          if(!data.url.startsWith(prefix)||!/^[a-f0-9-]{36}$/.test(data.url.slice(prefix.length)))throw Error()
          data.url=config.origin+data.url.slice(local.length)
          res.end(JSON.stringify(data))
        }catch{fail(502,'INVALID_PREVIEW')}
      })
    })
    upstream.on('timeout',()=>upstream.destroy(new Error('Timeout')))
    upstream.on('error',()=>fail(502,'BACKEND_UNAVAILABLE'))
    res.on('close',()=>{if(!res.writableEnded)upstream.destroy()})
    req.pipe(upstream)
  })
}
module.exports=gateway
