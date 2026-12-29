/** No model contents, source rows, target URL or credentials are embedded in the standalone trial form. */
const zh = {
  title: '试用模型', scope: '私有服务', guest: '受邀试用', version: '第 {n} 版',
  disabled: '服务已停用或来源已变更。请回到原对话查看发布记录。',
  example: '输入一条要分类的文本', help: '最多 512 个字符。提交后将调用一次已发布的模型，消耗工作区资源。请勿输入敏感信息。',
  submit: '提交并查看分类', working: '正在调用模型，请稍候…', result: '预测类别', remain: '剩余试用次数',
  share: '邀请他人试用', access: '持链接的人可在 15 分钟内提交 3 次，失败也会计数。新邀请会替换旧邀请。重新加载插件或停用服务会使邀请失效。',
  local: '本机地址只能在这台电脑上打开。', network: '受邀者需要能连接到这台主机。',
  make: '生成试用链接', revoke: '撤销邀请', gone: '邀请已撤销', open: '打开受邀者页面', copy: '复制邀请链接', copied: '已复制',
  expired: '邀请已失效或使用次数已用完。请向邀请人获取新的链接。', busy: '有人正在试用这个版本，请稍后再提交。',
  failed: '未能取得结果。请联系发布人检查服务状态。系统不会自动重试。',
  stop: '要停用服务，请回到训练对话，发送“停用第 {n} 版”。',
}
const en: Record<keyof typeof zh, string> = {
  title: 'Try the model', scope: 'Private service', guest: 'Guest trial', version: 'Version {n}',
  disabled: 'This service stopped or changed. Check the release in the original chat.',
  example: 'Enter one text to classify', help: 'Up to 512 characters. Each submission uses workspace resources for one call. Avoid sensitive data.',
  submit: 'Classify text', working: 'Waiting for the model…', result: 'Predicted class', remain: 'Trials left',
  share: 'Invite a tester', access: 'Anyone with the link has 3 attempts in 15 minutes, including failed calls. Creating another link, reloading the plugin or stopping the service invalidates the previous invitation.',
  local: 'This address only works on this computer.', network: 'The tester needs access to this host.',
  make: 'Create trial link', revoke: 'Revoke invitation', gone: 'Invitation revoked', open: 'Open guest page', copy: 'Copy invitation link', copied: 'Copied',
  expired: 'The invitation expired or ran out of attempts. Ask for another link.', busy: 'This version is busy. Submit again later.',
  failed: 'No result received. Ask the publisher to check the service. The call will not repeat automatically.',
  stop: 'To stop the service, send “Stop version {n}” in the training chat.',
}

/** @param key - response CSP nonce. @param visitor - limited trial page.
 * @param version - authorized version, omitted for guests and inactive releases.
 * @param chinese - preferred language.
 * @returns a self-contained trial form with no third-party requests.
 */
export function trialPage(key: string, visitor: boolean, version: number | undefined, chinese: boolean): string {
  const t = chinese ? zh : en
  const active = visitor || version !== undefined
  return `<!doctype html><html lang="${chinese ? 'zh' : 'en'}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${t.title} · Eidolon</title>
<style nonce="${key}">
:root{color-scheme:light dark}
*{box-sizing:border-box}body{margin:0;background:#f6f7f9;color:#192335;font:16px/1.6 system-ui,sans-serif}
main{max-width:650px;margin:6vh auto;padding:24px}header{font-weight:600;color:#425472;letter-spacing:.025em}h1{font-size:29px;margin:.6em 0}
form,details{padding:22px;border:1px solid #dfe5ec;background:white;border-radius:16px;margin-bottom:16px}
textarea,input{display:block;width:100%;margin-top:12px;resize:vertical;border:1px solid #b4becb;border-radius:9px;padding:12px;color:inherit;font:inherit}
button,a{font:inherit;color:#1653ae;background:#eef4ff;padding:8px 14px;border:0;border-radius:9px;cursor:pointer;margin:4px 6px 4px 0;display:inline-block}
button[type=submit]{background:#1d54b4;color:white}button:disabled{opacity:.55;cursor:not-allowed}p{font-size:14px;color:#536379}summary{cursor:pointer}
output{display:block;overflow-wrap:anywhere;font-weight:600;white-space:pre-line}output:not(:empty){margin-top:16px;background:#f0f6fb;border-radius:9px;padding:14px}
button:focus-visible,a:focus-visible,summary:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #4586ef;outline-offset:3px}
label,summary{font-weight:600}textarea{font-weight:400;background:transparent}input{background:transparent}
#revoke{color:#ae3936;background:none}
@media(hover:hover){button:enabled:hover,a:hover{box-shadow:0 0 0 1px currentColor}summary:hover{text-decoration:underline}}
@media(max-width:480px){main{margin:0 auto;padding:18px 14px}form,details{padding:16px}h1{font-size:24px}button[type=submit]{width:100%}}
@media(prefers-color-scheme:dark){
body{background:#17191d;color:#eceff5}header,p{color:#b5bfce}
form,details{background:#22252b;border-color:#414852}textarea,input{border-color:#626c7a}
button,a,output:not(:empty){color:#bcd5ff;background:#2b3a50}button[type=submit]{background:#305fbf}#revoke{color:#ffa4a0}
}
</style><main><header>Eidolon · ${visitor ? t.guest : t.scope}</header>
<h1>${t.title} ${version ? t.version.replace('{n}', String(version)) : ''}</h1>
${!active ? '<p>' + t.disabled + '</p>' : `<form id="trial">
<label>${t.example}<textarea rows="5" id="input" aria-describedby="help" maxlength="512" required></textarea></label>
<p id="help">${t.help}</p><button id="submit" type="submit" disabled>${t.submit}</button>
<output aria-live="polite" id="result"></output></form>
${visitor ? '' : `<details><summary>${t.share}</summary>
<p>${t.access}</p><p id="reach"></p><button id="invite">${t.make}</button><button id="revoke">${t.revoke}</button>
<div id="share" hidden><input readonly id="link" aria-label="${t.share}"><button id="copy">${t.copy}</button>
<a id="open" rel="noreferrer noopener" target="_blank">${t.open}</a></div>
<output id="state" aria-live="polite"></output></details><p>${t.stop.replace('{n}', String(version))}</p>`}
<script nonce="${key}">
const t=${JSON.stringify(t)}, guest=${visitor}, el=id=>document.getElementById(id)
const token=location.hash.slice(1)
if(guest) history.replaceState(null,'',location.pathname)
async function send(body) {
 const response=await fetch(location.pathname,{method:'POST',credentials:guest?'omit':'same-origin',redirect:'error',
 headers:{'Content-Type':'application/json','X-Eidolon':'trial',...(guest?{'X-Trial-Key':token}:{})},body:JSON.stringify(body)})
 if(!response.ok)throw response.status
 return response.json()
}
function error(s){return s===429?t.busy:s===410||s===403?guest?t.expired:t.disabled:t.failed}
if(guest&&!token){el('result').textContent=t.expired;el('submit').disabled=true}
el('trial').onsubmit=async e=>{
 e.preventDefault()
 const text=el('input'), submit=el('submit'), result=el('result')
 if(submit.disabled||!text.value.trim())return
 submit.disabled=text.readOnly=true
 result.textContent=t.working
 try{
  const r=await send({action:'predict',input:text.value})
  result.textContent=t.version.replace('{n}',r.version)+' · '+t.result+'  '+r.output+(guest?'\\n'+t.remain+'  '+r.remaining:'')
 }catch(s){result.textContent=error(s)}finally{submit.disabled=text.readOnly=false}
}
el('input').oninput=()=>{
 if(guest&&!token)return
 el('submit').disabled=!el('input').value.trim()
 el('result').textContent=''
}
if(!guest){
 el('reach').textContent=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?t.local:t.network
 for(const action of ['invite','revoke'])el(action).onclick=async()=>{
  el('invite').disabled=el('revoke').disabled=true
  el('share').hidden=true
  try{
   const r=await send({action})
   el('state').textContent=r.revoked?t.gone:''
   if(r.link){el('open').href=el('link').value=location.origin+r.link;el('share').hidden=false}
  }catch(s){el('state').textContent=error(s)}finally{el('invite').disabled=el('revoke').disabled=false}
 }
 el('copy').onclick=async()=>{try{await navigator.clipboard.writeText(el('link').value);el('state').textContent=t.copied}catch{el('link').select()}}
}
</script>`}</main></html>`
}
