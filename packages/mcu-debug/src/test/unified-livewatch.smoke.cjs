const assert = require('node:assert/strict');
const fs = require('node:fs');
const cp = require('node:child_process');
const vscode = require('vscode');
const base = process.env.MCU_UNIFIED_SMOKE || '/tmp/mcu-unified-smoke';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { const end = Date.now() + 20000; while (!await fn()) { if (Date.now() > end) throw new Error('Timeout: ' + fn); await sleep(40); } }
async function cdp() {
    const targets = await (await fetch(`http://127.0.0.1:${process.env.MCU_UNIFIED_PORT || 9341}/json/list`,{signal:AbortSignal.timeout(8000)})).json();
    const target = targets.find(t => t.type === 'page' && t.url.includes('workbench'));
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r,j) => {socket.addEventListener('open',r,{once:true});socket.addEventListener('error',j,{once:true});});
    let seq = 0; const pending = new Map(), sessions = new Map();
    socket.addEventListener('message', ({data}) => {const m=JSON.parse(data),p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);});
    const call = (method,params={},sessionId) => new Promise((resolve,reject) => {const id=++seq;pending.set(id,{resolve,reject,timer:setTimeout(()=>reject(new Error('CDP timeout '+method)),6000)});socket.send(JSON.stringify({id,method,params,sessionId}));});
    const evaluate = async(expression,id) => {const r=await call('Runtime.evaluate',{expression,returnByValue:true},id);if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    const find = selector => `(()=>{function f(d){if(d.querySelector(${JSON.stringify(selector)}))return d;for(const x of d.querySelectorAll('iframe')){try{if(x.contentDocument){const c=f(x.contentDocument);if(c)return c;}}catch{}}return null;}return f(document);})()`;
    const web = async selector => {let session;await until(async()=>{const {targetInfos}=await call('Target.getTargets');for(const t of targetInfos.filter(t=>t.type==='iframe')){let id=sessions.get(t.targetId);if(!id){id=(await call('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId;sessions.set(t.targetId,id);}if(await evaluate(`!!${find(selector)}`,id)){session=id;return true;}}return false;});return expression=>evaluate(`(()=>{const d=${find(selector)};${expression}})()`,session);};
    return { call, evaluate, web, close:()=>socket.close(), capture:async name=>{await sleep(300);const {data}=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`${base}/${name}.png`,Buffer.from(data,'base64'));} };
}
exports.run = async () => {
    fs.mkdirSync(base,{recursive:true});
    let ui, factory, session;
    const results = { hardware:false }, calls = [], values = {'motor.speed':'17','motor.kp':'1.25','motor.ignored':'999'};
    let api, adapter;
    try {
        const extension = vscode.extensions.getExtension(process.env.MCU_SMOKE_EXTENSION_ID || 'Runzelee.mcu-ai-debug');
        api = await extension.activate();
        assert(api.unifiedLiveWatch);
        const folder = vscode.workspace.workspaceFolders[0];
        const launchFile = folder.uri.fsPath + '/.vscode/launch.json';
        const originalLaunch = fs.existsSync(launchFile) ? fs.readFileSync(launchFile, 'utf8') : undefined;
        const warnings = [], oldWarning = vscode.window.showWarningMessage;
        vscode.window.showWarningMessage = async message => { warnings.push(message); return undefined; };
        try {
            for (const extra of [{}, { servertype: 'invalid-server' }])
                assert.equal(await vscode.debug.startDebugging(folder, { name: 'Unconfigured MCU', type: 'mcu-debug', request: 'launch', ...extra }), false);
        } finally { vscode.window.showWarningMessage = oldWarning; }
        assert.equal(warnings.length, 2);
        assert(warnings.every(message => message.includes(folder.name)));
        assert.match(warnings[0], /尚未配置.*servertype/);
        assert.match(warnings[1], /invalid-server.*不受支持/);
        assert.equal(fs.existsSync(launchFile) ? fs.readFileSync(launchFile, 'utf8') : undefined, originalLaunch);
        assert.equal(vscode.debug.activeDebugSession, undefined);
        results.workspaceConfigurationGuard = true;
        if(extension.id.toLowerCase()==='norlive666.mcu-ai-workbench'){
            assert.equal(extension.packageJSON.displayName,'MCU AI Workbench');
            assert.equal(extension.packageJSON.publisher,'norlive666');
            assert.equal(extension.packageJSON.icon,'images/workbench-icon.png');
            for(const containers of Object.values(extension.packageJSON.contributes.viewsContainers))
                for(const container of containers)assert.equal(container.icon,'images/workbench-sidebar.svg');
            results.workbenchIdentityAndIcons=true;
        }
        const pkg=extension.packageJSON;
        assert(!pkg.contributes.commands.some(c=>/saveSnapshot|toggleBatchEdit|unified.batch|unified.snapshot/.test(c.command)));
        const stop=pkg.contributes.menus['view/title'].find(m=>m.command==='mcu-ai-debug.unified.stop');
        const start=pkg.contributes.menus['view/title'].find(m=>m.command==='mcu-ai-debug.unified.record');
        assert.equal(stop.group,start.group);results.simplifiedToolbar=true;
        await vscode.workspace.getConfiguration('mcu-ai-debug').update('cockpit.sessionMode','current',vscode.ConfigurationTarget.Global);
        await vscode.commands.executeCommand('workbench.view.extension.mcu-ai-debug');
        await vscode.commands.executeCommand('mcu-ai-debug.features.focus');
        ui = await cdp();
        await ui.call('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false});
        await until(async()=> (await ui.evaluate(`[...document.getElementById('workbench.parts.sidebar').querySelectorAll('.pane-header')].map(x=>x.textContent)`)).length === 2);
        const headers=await ui.evaluate(`[...document.getElementById('workbench.parts.sidebar').querySelectorAll('.pane-header')].map(x=>x.textContent)`);
        assert(headers.some(t=>t.includes('功能与 AI 工具')) && headers.some(t=>t.includes('Live Watch')));
        assert(!headers.some(t=>t.includes('GDB Live Watch') || t.includes('JSON Live Watch')));
        const guide=await ui.web('a[href="command:mcu-ai-debug.features.copy"]');
        assert(await guide('return d.body.textContent.includes("var read / write") && d.body.textContent.includes("record config");'));
        await vscode.commands.executeCommand('mcu-ai-debug.features.copy');
        const clipboard=await vscode.env.clipboard.readText();
        for(const text of ['var read','var write','graph set','record config save','get_livewatch_variables','rsp-probe','serial serve','log watch','fault arm','trace can']) assert(clipboard.includes(text),text);
        results.sidebarGuide=true;fs.appendFileSync(base+'/progress.log','sidebar ready\n');
        class FakeAdapter {
            constructor(){this.emitter=new vscode.EventEmitter();this.onDidSendMessage=this.emitter.event;this.seq=1;}
            send(message){this.emitter.fire({seq:this.seq++,...message});}
            event(event,body){this.send({type:'event',event,body});}
            handleMessage(r){
                calls.push(r);let body={};const a=r.arguments??{};
                if(r.command==='initialize')body={supportsConfigurationDoneRequest:true,supportsSetExpression:true};
                if(['attach','launch'].includes(r.command))this.config=a;
                if(r.command==='get-arguments')body=this.config;
                if(r.command==='threads')body={threads:[{id:1,name:'Mock MCU'}]};
                if(r.command==='stackTrace')body={stackFrames:[],totalFrames:0};
                if(r.command==='scopes')body={scopes:[]};
                if(r.command==='variables')body={variables:[]};
                if(r.command==='execute-command'){
                    const c=a.command;
                    const result=c.startsWith('-data-evaluate-expression')?{value:String(c.includes('$lr')?0xfffffff9:c.includes('$msp')?0x20000100:c.includes('ESR')?4:0x8000200)}:
                        c.startsWith('-data-disassemble')?{asm_insns:[{line:'42'}]}:{bkpt:{number:c.startsWith('-dprintf')?'7':'9'}};
                    body={miOutput:{resultRecord:{resultClass:'done',result}}};
                }
                if(['readMemory','readMemoryLive'].includes(r.command)){
                    const b=Buffer.alloc(a.count);
                    if(a.memoryReference==='0xe000ed28'){b.writeUInt32LE(0x8200);b.writeUInt32LE(0x40000000,4);b.writeUInt32LE(4,16);}
                    else if(a.memoryReference==='0x20000100')b.writeUInt32LE(0x08001000,24);
                    else if(a.memoryReference==='0x20001000'){
                        const n=this.tick=(this.tick||0)+1;
                        b.writeUInt32LE(n);b.writeUInt32LE(1000000,4);
                        for(let i=0;i<n&&i<128;i++){b.writeUInt32LE(i*100+20,8+i*12);b.writeUInt32LE(10,12+i*12);b.writeUInt32LE(i+1,16+i*12);}
                    }
                    body={data:b.toString('base64')};
                }
                if(['evaluate','evaluateLive'].includes(r.command)){
                    if(a.expression.startsWith('(unsigned long)&mwai_') && !a.expression.includes('_rx['))body={result:'0x20001000',variablesReference:0};
                    else if(a.expression==='motor')body={result:'{...}',variablesReference:10,variableObject:{name:'motor',value:'{...}',type:'Motor',variablesReference:10,gdbVarName:'mock_motor'}};
                    else if(a.expression in values)body={result:values[a.expression],variablesReference:0,variableObject:{name:a.expression,value:values[a.expression],type:'float',variablesReference:0,gdbVarName:'mock_'+a.expression}};
                    else if(a.context==='repl')body={result:'',variablesReference:0};
                    else {this.send({type:'response',request_seq:r.seq,command:r.command,success:false,message:'unknown variable'});return;}
                }
                if(r.command==='variablesLive')body={variables:['speed','kp','ignored'].map(name=>({name,evaluateName:'motor.'+name,value:values['motor.'+name],type:'float',variablesReference:0,gdbVarName:'mock_motor.'+name}))};
                if(['setExpression','setExpressionLive'].includes(r.command)){values[a.expression]=a.value;body={value:a.value,variablesReference:0};}
                if(r.command==='registerClient')body={sessionId:'mock-live'};
                this.send({type:'response',request_seq:r.seq,command:r.command,success:true,body});
                if(['attach','launch'].includes(r.command))this.event('initialized');
                if(r.command==='configurationDone')this.event('stopped',{reason:'pause',threadId:1,allThreadsStopped:true});
                if(['disconnect','terminate'].includes(r.command))this.event('terminated');
            }
            dispose(){this.emitter.dispose();}
        }
        factory=vscode.debug.registerDebugAdapterDescriptorFactory('mcu-debug',{createDebugAdapterDescriptor(){adapter=new FakeAdapter();return new vscode.DebugAdapterInlineImplementation(adapter);}});
        assert(await vscode.debug.startDebugging(folder,{name:'Unified Mock',type:'mcu-debug',request:'attach',servertype:'external',gdbTarget:'localhost:3333',cwd:folder.uri.fsPath,executable:'/bin/true',liveWatch:{enabled:false},rttConfig:{enabled:false},...(process.env.MCU_STM32_RECOVERY_SMOKE?{preLaunchTask:'MCU AI Workbench: Build STM32'}:{})}));
        if(process.env.MCU_STM32_RECOVERY_SMOKE){
            const attempts=JSON.parse(fs.readFileSync(folder.uri.fsPath+'/build-attempts.json','utf8'));
            assert.deepEqual(attempts,[{cmake:false,clangd:false,gitignore:false},{cmake:true,clangd:true,gitignore:true}]);
            results.failedBuildCompletionAndSingleRetry=true;
        }
        await until(()=>api.sessionBridge.bindings.size===1);
        const binding=[...api.sessionBridge.bindings.values()][0];session=binding.session;
        await until(()=>binding.socket.record.status==='paused');
        const entry=extension.extensionPath+'/dist/mcu-ai-debug-cli.js';
        async function cli(args,selected=true){return new Promise((resolve,reject)=>cp.execFile('node',[entry,...args,...selected?['--session',binding.socket.record.id]:[]],{cwd:folder.uri.fsPath},(error,stdout,stderr)=>{if(error)reject(new Error(stderr||stdout||error.message));else try{const data=JSON.parse(stdout);assert.equal(data.ok,true);resolve(data.data);}catch(e){reject(e);}}));}
        const beforeConfig=fs.readFileSync(folder.uri.fsPath+'/.vscode/launch.json','utf8');
        assert.equal((await cli(['var','read','G:motor.speed'])).variables[0].result,'17');
        const written=await cli(['var','write','G:motor.kp','-2.5']);
        assert.equal(written.variables[0].before,'1.25');assert.equal(written.variables[0].result,'-2.5');
        await assert.rejects(cli(['var','write','G:motor','1']),/叶子/);
        await assert.rejects(cli(['var','write','G:motor.speed','foo()']),/写入值/);
        await assert.rejects(cli(['var','read','G:missing']),/unknown variable/);
        results.pausedReadWriteReadback=true;
        const point=await cli(['log','add','motor.c:3','speed=%d','motor.speed']);
        assert.equal(point.id,'p7');
        adapter.event('output',{category:'console',output:'speed=17\n'});
        assert.equal((await cli(['log','search','speed=17','--source','gdb'])).at(-1).message,'speed=17');
        await cli(['log','remove',point.id]);
        assert(calls.some(c=>c.arguments?.command==='-break-delete 7'));
        assert.equal((await cli(['fault','can','hcan1'])).busOff,true);
        await cli(['fault','arm']);
        adapter.event('stopped',{reason:'breakpoint',threadId:1,allThreadsStopped:true});
        await until(async()=>!!(await cli(['fault','status'])).last);
        const diag=(await cli(['fault','status'])).last;
        assert.equal(diag.faultPc,'0x08001000');assert.equal(diag.source[0].line,'42');
        await cli(['fault','disarm']);
        assert(calls.some(c=>c.arguments?.command==='-break-delete 9'));
        results.printPointAndAutoFault=true;
        api.liveWatchProvider.constructor.session=session;api.liveWatchProvider.liveSessionId='mock-live';
        adapter.event('continued',{threadId:1,allThreadsContinued:true});
        await until(()=>binding.socket.record.status==='running');
        api.liveWatchProvider.liveSessionId=undefined;
        await assert.rejects(cli(['var','read','G:motor.speed']),/手动暂停/);
        api.liveWatchProvider.liveSessionId='mock-live';
        assert.equal((await cli(['var','read','G:motor.speed'])).variables[0].result,'17');
        assert.equal((await cli(['var','write','G:motor.kp','2.75'])).variables[0].result,'2.75');
        assert(calls.some(c=>c.command==='setExpressionLive'));
        assert(!calls.some(c=>c.command==='pause'),'tools must not pause the running MCU');
        results.runningLiveReadWrite=true;
        const watch=await cli(['log','watch','motor.speed','--when','>10','--interval','50']);
        assert((await cli(['log','read','--source','watch'])).some(x=>x.message.includes('motor.speed=17')));
        await cli(['log','remove',watch.id]);
        assert.equal((await cli(['fault','heartbeat','motor.speed','--interval','50'])).changed,false);
        const file=folder.uri.fsPath+'/timing.c';
        fs.writeFileSync(file,'void tick(void){}');
        await cli(['trace','add','tick','--file','timing.c'],false);
        const hal=folder.uri.fsPath+'/hal.c';
        fs.writeFileSync(hal,'int HAL_CAN_GetRxMessage(void *hcan,void *pHeader){return HAL_OK;}');
        await cli(['trace','can','--bus','CAN1','--id','0x201','--file','hal.c'],false);
        const capture=await cli(['trace','start','--interval','30','--duration','2']);
        assert.equal(capture.unavailable.length,1);
        assert.equal(capture.points.length,1);
        await sleep(180);
        const report=await cli(['trace','stop']);
        assert.equal(report.points[0].durationUs.mean,10);assert.equal(report.points[0].periodUs.mean,100);
        await cli(['trace','remove','--all','--file','timing.c'],false);
        await cli(['trace','remove','--all','--file','hal.c'],false);
        assert.equal(fs.readFileSync(file,'utf8'),'void tick(void){}');
        results.runningWatchHeartbeatTrace=true;
        await cli(['watch','add','motor.speed','motor.kp','motor.ignored','motor']);
        await api.liveWatchProvider.refresh();
        const source={sessionId:session.id,sessionName:session.name,transport:'UART',port:'/dev/mockUART',label:'UART'};
        const feed=data=>{for(const f of api.rttWatchProvider.store.feed(source,Buffer.from(JSON.stringify(data)+'\n')))api.rttWatchProvider.accept(f);};
        feed({rpm:4000,private:999,group:{gain:3},arr:[1,2]});
        const listed=await cli(['watch','list']);
        assert(listed.variables.some(f=>f.selector.source==='G'&&f.selector.expression==='motor.speed'));
        const rpm=listed.variables.find(f=>f.selector.source==='J'&&f.selector.path[0]==='rpm');assert(rpm?.active);
        assert.equal((await cli(['var','read',rpm.key])).variables[0].value,4000);
        await assert.rejects(cli(['var','write',rpm.key,'5']),/只读/);
        const selectors=['G:motor.speed',rpm.selector];
        fs.writeFileSync(folder.uri.fsPath+'/variables.json',JSON.stringify({variables:selectors}));
        await cli(['graph','set','--file','variables.json']);
        assert.equal(api.unifiedLiveWatch.graph.getGraphKeys().length,2);
        await cli(['graph','remove','G:motor.speed']);assert.equal((await cli(['graph','list'])).length,1);
        await cli(['graph','add','G:motor.speed']);assert.equal((await cli(['graph','list'])).length,2);
        await cli(['record','config','save','--name','selected','--file','variables.json'],false);
        assert.equal((await cli(['record','config','load','--name','selected'])).variables.length,2);
        const output=base+'/selected.csv';fs.rmSync(output,{force:true});
        await cli(['record','start','--profile','selected','--output',output]);
        await api.liveWatchProvider.receivedVariableUpdates({session,body:{sessionId:'mock-live',updates:[{name:'mock_motor.speed',value:'22',in_scope:'true'},{name:'mock_motor.ignored',value:'1234',in_scope:'true'}]}});
        feed({rpm:4100,private:888,group:{gain:4},arr:[2,3]});
        await cli(['record','stop']);
        const csv=fs.readFileSync(output,'utf8');assert.equal(csv.trim().split('\n').length,3);assert(csv.includes('[G] motor.speed')&&csv.includes('[J] JSON.rpm'));
        assert(!csv.includes('ignored')&&!csv.includes('private')&&!csv.includes('"1234"')&&!csv.includes('"888"'));
        await assert.rejects(cli(['record','start','--profile','selected','--output',output]),/EEXIST/);
        results.strictMixedCsv=true;fs.appendFileSync(base+'/progress.log','csv ready\n');
        // Real tree/graph webviews, not HTML snapshots or mocked VS Code APIs.
        await vscode.commands.executeCommand('mcu-ai-debug.unifiedLiveWatch.focus');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        const tree=await ui.web('#tree-root');
        await until(()=>tree('return d.body.textContent.includes("[G] motor.speed") && d.body.textContent.includes("[J] rpm");'));
        assert.equal(await tree('return [...d.querySelectorAll("li[data-id]")].filter(x=>x.dataset.id.startsWith("J:")).some(x=>x.querySelector(".actions .codicon-edit"));'),false);
        const motorRow='[...d.querySelectorAll("#tree-root > ul > li")].find(x=>x.querySelector(":scope > .tree-content .label")?.textContent.trim()==="[G] motor")';
        await tree(`(${motorRow}).querySelector(".codicon-chevron-right").click();`);
        await until(()=>tree(`return [...(${motorRow}).querySelectorAll(".label")].some(x=>x.textContent.trim()==="speed");`));
        assert.equal(await tree(`return [...(${motorRow}).querySelectorAll(':scope > div[id^="children-"] .label')].some(x=>/^\\[[GJ]\\]/.test(x.textContent.trim()));`), false);
        const jsonGroup='[...d.querySelectorAll("#tree-root > ul > li")].find(x=>x.querySelector(":scope > .tree-content .label")?.textContent.trim()==="[J] group")';
        await tree(`(${jsonGroup}).querySelector(".codicon-chevron-right").click();`);
        await until(()=>tree(`return [...(${jsonGroup}).querySelectorAll(".label")].some(x=>x.textContent.trim()==="gain");`));
        feed({rpm:4100,private:888,group:{gain:5},arr:[2,3]});
        await sleep(200);
        assert.equal(await tree(`return [...(${jsonGroup}).querySelectorAll(':scope > div[id^="children-"] .label')].some(x=>/^\\[[GJ]\\]/.test(x.textContent.trim()));`), false);
        results.rootOnlySourceMarkers=true;
        const underlyingMotor=(await api.liveWatchProvider.getChildren()).find(x=>x.label==='motor');
        assert.equal(underlyingMotor.expanded,true,'expanding from the tree saves the underlying state');
        await tree(`(${motorRow}).querySelector(".codicon-chevron-down").click();`);
        await until(async()=>(await api.liveWatchProvider.getChildren()).find(x=>x.label==='motor').expanded===false);
        await tree(`const row=[...d.querySelectorAll("#tree-root > ul > li")].find(x=>x.querySelector(":scope > .tree-content .label")?.textContent.trim()==="[G] motor.ignored");row.querySelector('[onclick^="deleteItem"]').click();`);
        await until(()=>tree('return ![...d.querySelectorAll("#tree-root > ul > li .label")].some(x=>x.textContent.trim()==="[G] motor.ignored");'));
        assert(!(await api.liveWatchProvider.getChildren()).some(x=>x.label==='motor.ignored'));
        results.treeExpandCollapseAndDelete=true;
        const graph=await ui.web('#graph-canvas');
        await until(()=>graph('return d.querySelectorAll(".legend-name").length===2;'));
        for(let i=0;i<30;i++){await api.liveWatchProvider.receivedVariableUpdates({session,body:{sessionId:'mock-live',updates:[{name:'mock_motor.speed',value:String(30+Math.sin(i/3)*8),in_scope:'true'}]}});feed({rpm:4200+Math.cos(i/3)*200,private:0});await sleep(35);}
        await until(()=>graph('return d.querySelector("#empty-state").hidden;'));
        await ui.capture('unified-livewatch-graph');
        await cli(['graph','clear']);
        const selecting=api.unifiedLiveWatch.openGraph();
        const picker=await ui.web('#variables');
        await until(()=>picker('return [...d.querySelectorAll("input")].some(x=>x.getAttribute("aria-label")==="[G] motor");'));
        await picker('[...d.querySelectorAll("input")].find(x=>x.getAttribute("aria-label")==="[G] motor").closest("summary").click();');
        await until(()=>picker('return d.querySelectorAll("details ul input").length===3;'));
        // The nested member and a J scalar can be selected together.
        await picker('const member=[...d.querySelectorAll("details ul input")].find(x=>x.getAttribute("aria-label").includes("kp"));if(!member)throw new Error(d.body.textContent);member.click();[...d.querySelectorAll("input")].find(x=>x.getAttribute("aria-label")==="[J] rpm").click();d.querySelector("#accept").click();');
        await selecting;
        const selected=await cli(['graph','list']);assert.equal(selected.length,2);assert(selected.some(f=>f.selector.expression==='motor.kp'));
        results.expandableMixedPicker=true;fs.appendFileSync(base+'/progress.log','picker ready\n');
        // Exercise the actual record mode/profile/save UI path with explicit user choices.
        const originalPick=vscode.window.showQuickPick, originalSave=vscode.window.showSaveDialog;
        const uiOutput=base+'/profile-ui.csv';fs.rmSync(uiOutput,{force:true});
        let savePrompts=0;
        try{
            vscode.window.showQuickPick=async items=>typeof items[0]==='string'?'selected':items.find(i=>i.mode==='profile');
            vscode.window.showSaveDialog=async()=>{savePrompts++;return savePrompts===1?undefined:vscode.Uri.file(uiOutput);};
            await api.unifiedLiveWatch.startRecordingUI();
            assert.equal(savePrompts,0,'start must not ask for destination');
            feed({rpm:4300,private:900});
            await api.unifiedLiveWatch.stopRecording();
            assert.equal(api.unifiedLiveWatch.recordStatus().pendingSave,true,'cancel retains samples');
            await api.unifiedLiveWatch.stopRecording();
            assert.equal(api.unifiedLiveWatch.recordStatus().pendingSave,false);
        }finally{vscode.window.showQuickPick=originalPick;vscode.window.showSaveDialog=originalSave;}
        assert(fs.readFileSync(uiOutput,'utf8').includes('"4300"'));assert(!fs.readFileSync(uiOutput,'utf8').includes('"900"'));
        results.profileRecordingUI=true;
        const manualOutput=base+'/manual-ui.csv';fs.rmSync(manualOutput,{force:true});
        try {
            vscode.window.showQuickPick=async items=>items.find(i=>i.mode==='manual');
            vscode.window.showSaveDialog=async()=>vscode.Uri.file(manualOutput);
            const starting=api.unifiedLiveWatch.startRecordingUI();
            const manualPicker=await ui.web('#variables');
            await until(()=>manualPicker('return d.querySelectorAll("input").length>1;'));
            await manualPicker('[...d.querySelectorAll("input")].find(x=>x.getAttribute("aria-label")==="[G] motor.kp").click();[...d.querySelectorAll("input")].find(x=>x.getAttribute("aria-label")==="[J] rpm").click();d.querySelector("#accept").click();');
            await starting;
            await api.liveWatchProvider.receivedVariableUpdates({session,body:{sessionId:'mock-live',updates:[{name:'mock_motor.kp',value:'3',in_scope:'true'}]}});
            feed({rpm:4400,private:98765});
            await api.unifiedLiveWatch.stopRecording();
        } finally {vscode.window.showQuickPick=originalPick;vscode.window.showSaveDialog=originalSave;}
        const manualCsv=fs.readFileSync(manualOutput,'utf8');
        assert(manualCsv.includes('[G] motor.kp')&&manualCsv.includes('[J] JSON.rpm'));
        assert(!manualCsv.includes('"98765"')&&!manualCsv.includes('motor.speed'));
        results.manualRecordingUI=true;
        assert.equal(fs.readFileSync(folder.uri.fsPath+'/.vscode/launch.json','utf8'),beforeConfig);
        assert(!calls.some(c=>['reset-device','restart','launch'].includes(c.command)));
        results.originalLaunchUnchanged=true;
        await vscode.commands.executeCommand('mcu-ai-debug.features.focus');
        const cmds=await vscode.commands.getCommands(true);if(cmds.includes('notifications.clearAll'))await vscode.commands.executeCommand('notifications.clearAll');if(cmds.includes('workbench.action.closeAuxiliaryBar'))await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
        await ui.capture('sidebar-features');
        fs.writeFileSync(base+'/result.json',JSON.stringify({ok:true,...results},null,2));
    } catch(error) {
        if(ui)await ui.capture('failed').catch(()=>{});
        fs.writeFileSync(base+'/result.json',JSON.stringify({ok:false,error:String(error),stack:error.stack,calls:calls.map(c=>c.command),...results},null,2));throw error;
    } finally {
        if(session)await vscode.debug.stopDebugging(session);
        factory?.dispose();ui?.close();
    }
};
