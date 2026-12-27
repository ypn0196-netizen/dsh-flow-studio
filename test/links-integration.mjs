import {spawnSync} from 'node:child_process'
const r=spawnSync(process.execPath,['test/native.mjs'],{env:{...process.env,FLOW_FIXTURE:'1',FLOW_SESSION_LINKS:'1'},stdio:'inherit',windowsHide:true})
if(r.error)throw r.error
process.exitCode=r.status??1
