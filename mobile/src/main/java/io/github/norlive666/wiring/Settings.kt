package io.github.norlive666.wiring

import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.compose.ui.graphics.luminance

val palette=linkedMapOf("雾紫" to 0x826CE5,"樱粉" to 0xEB7499,"晴空" to 0x1DA6BB,"薄荷" to 0x21AC92,
    "蓝莓" to 0x557EE6,"桃杏" to 0xE78952,"珊瑚" to 0xEF6766,"青柠" to 0x80A848,
    "丁香" to 0xAF76D1,"湖蓝" to 0x4A97CD,"玫瑰" to 0xD96383,"松石" to 0x298C89,
    "奶茶" to 0xB88565,"雾蓝" to 0x738CB5,"石墨" to 0x636C7B,"海军蓝" to 0x434E85)
fun hex(color:Int)="#%06X".format(color)
fun Screen.pickColor(title:String,initial:Int,apply:(Int)->Unit)=sheet(title){
    var value by remember{mutableStateOf(hex(initial))}
    val n=value.removePrefix("#").takeIf{it.matches(Regex("[a-fA-F0-9]{6}"))}?.toIntOrNull(16)
    palette.entries.chunked(4).forEach{row->
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceAround){
            for((text,color) in row)Column(Modifier.clickable{apply(color);pulse();close()},horizontalAlignment=Alignment.CenterHorizontally){
                Box(Modifier.size(40.dp).background(rgb(color),CircleShape),contentAlignment=Alignment.Center){
                    if(n==color)Icon(Icons.Outlined.Check,"选中",tint=Color.White)
                }
                Text(text,fontSize=13.sp)
            }
        }
    }
    Field("自定义 HEX",value){value=it}
    val v=n?:initial
    listOf(16,8,0).forEachIndexed{i,shift->
        Row(verticalAlignment=Alignment.CenterVertically){
            val channel=(v shr shift) and 255
            Text("RGB"[i].toString()+"  "+channel,Modifier.width(65.dp))
            Slider(channel.toFloat(),{value=hex((v and (255 shl shift).inv()) or (it.toInt() shl shift))},valueRange=0f..255f)
        }
    }
    Button({apply(v);pulse();close()},Modifier.fillMaxWidth(),enabled=n!=null,
        colors=ButtonDefaults.buttonColors(containerColor=rgb(v),contentColor=if(rgb(v).luminance()>.38f)Color.Black else Color.White)){
        Text(if(n==null)"请输入六位 HEX" else "应用 "+hex(v))
    }
}
fun Screen.projects()=sheet("切换工程"){
    Primary("新建工程"){input("新建工程","","工程名称"){vm.create(it)}}
    vm.data.projects.forEachIndexed{i,p->
        Tile(if(i==vm.data.active)Icons.Outlined.CheckCircle else Icons.Outlined.Folder,p.title,
            "${p.graph.modules.size} 个模块 · ${p.graph.wires.size} 条线"){
            if(i!=vm.data.active)vm.switch(vm.data.copy(active=i))
            else vm.tab=0
            settings="";close()
        }
    }
    TextButton({input("重命名",vm.data.project.title,"工程名称"){n->
        require(vm.data.projects.none{it.title==n && it.id!=vm.data.project.id}){"工程名重复"}
        vm.update(vm.data.withProject(vm.data.project.copy(title=n)))
    }}){Text("重命名当前工程")}
    if(vm.data.projects.size>1)TextButton({confirm("删除当前工程","「${vm.data.project.title}」中的模块和接线将被删除，不能撤销。"){
        vm.switch(vm.data.copy(projects=vm.data.projects-vm.data.project,active=0))
    }}){Text("删除当前工程",color=MaterialTheme.colorScheme.error)}
}
fun Screen.exchange()=sheet("导入与导出"){
    Primary("导入线束或备份"){close();host.open.launch(arrayOf("*/*"))}
    Text("把线束 JSON 传到电脑，在插件的「线束图」中选择「导入线束」。",fontSize=14.sp)
    Format.entries.forEach{f->
        Tile(Icons.Outlined.FileDownload,f.label,trailing={
            IconButton({close();host.export(f,true)}){Icon(Icons.Outlined.Share,"分享"+f.label)}
        }){close();host.export(f,false)}
    }
}
@Composable fun Screen.Settings(){
    val modes=listOf("浅色","深色","跟随系统")
    AnimatedContent(settings,transitionSpec={
        (fadeIn(tween(180))+slideInHorizontally(tween(180)){if(targetState=="")-it/6 else it/6}) togetherWith fadeOut(tween(110))
    },label="设置子页"){page->
        FlowPage {
            when(page){
                "显示与交互"->{
                    OptionsRow(modes,modes[prefs.mode]){prefs(prefs.copy(mode=modes.indexOf(it)))}
                    Tile(Icons.Outlined.Vibration,"操作触感",trailing={Switch(prefs.haptic,null)}){prefs(prefs.copy(haptic=!prefs.haptic));pulse()}
                    Tile(Icons.Outlined.WbSunny,"全屏时保持亮屏",trailing={Switch(prefs.awake,null)}){prefs(prefs.copy(awake=!prefs.awake))}
                }
                "线束颜色"->{
                    val types=wireColors.keys+vm.data.projects.flatMap{it.graph.types+it.graph.ends.values.map{e->e.port.type}}+vm.data.templates.flatMap{it.ports.map{p->p.type}}
                    types.distinctBy{it.lowercase()}.forEach{t->
                        Tile(Icons.Outlined.Cable,t,hex(prefs.color(t)),rgb(prefs.color(t))){
                            pickColor(t,prefs.color(t)){c->prefs(prefs.copy(colors=prefs.colors+(t.lowercase() to c)))}
                        }
                    }
                }
                else->{
                    Label("外观")
                    Tile(Icons.Outlined.Palette,"主题颜色",palette.entries.find{it.value==prefs.accent}?.key?:hex(prefs.accent)){
                        pickColor("主题颜色",prefs.accent){prefs(prefs.copy(accent=it))}
                    }
                    Tile(Icons.Outlined.DarkMode,"显示与交互",modes[prefs.mode]){settings="显示与交互"}
                    Tile(Icons.Outlined.Cable,"线束颜色","按接口类型设置，独立于主题"){settings="线束颜色"}
                    Label("工程与数据")
                    Tile(Icons.Outlined.Folder,"工程管理",vm.data.project.title){projects()}
                    Tile(Icons.Outlined.IosShare,"导入与导出","线束 JSON、CSV、PNG 和完整备份"){exchange()}
                    Label("关于")
                    Tile(Icons.Outlined.SystemUpdate,"检查更新",if(host.updates.checking)"正在检查…" else "MCU Wiring · "+BuildConfig.VERSION_NAME){host.updates.check(true)}
                }
            }
        }
    }
}

@Composable fun Screen.ImportAndUpdates(){
    val w=host.incoming
    if(w!=null) {
        val all=host.restoreAll
        val graph=w.project.graph
        AlertDialog(onDismissRequest={host.incoming=null},title={Text(if(all)"恢复完整备份？" else "导入线束图？")},
            text={Text(if(all)"将用备份中的 ${w.projects.size} 个工程、${w.templates.size} 个模板和设置替换本机全部数据，不可撤销。"
                else "${graph.modules.size} 个模块、${graph.wires.size} 条线。导入为新工程，原工程保留。")},
            confirmButton={TextButton({
                if(all)vm.switch(w) else vm.create(uniqueName("导入的工程",vm.data.projects.map{it.title}),graph)
                settings="";host.incoming=null;host.say("已导入 "+vm.data.project.title)
            }){Text(if(all)"确认替换" else "新建并导入")}},
            dismissButton={TextButton({host.incoming=null}){Text("取消")}})
        return
    }
    val up=host.updates
    val r=up.release?:return
    val busy=up.progress>=0
    AlertDialog(onDismissRequest={if(!busy)up.release=null},title={Text("发现新版 "+r.code)},text={
        Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
            Text(BuildConfig.VERSION_NAME+" → "+r.code+"  ·  %.1f MB".format(r.size/1048576f))
            Text(r.notes,Modifier.heightIn(max=210.dp).verticalScroll(rememberScrollState()))
            if(busy){LinearProgressIndicator(progress={up.progress});Text("下载中 · ${(up.progress*100).toInt()}%")}
        }
    },confirmButton={if(!busy)TextButton({if(up.ready)up.install() else up.download()}){Text(if(up.ready)"立即安装" else "下载更新")}},
    dismissButton={TextButton({if(busy)up.cancel() else up.release=null}){Text(if(busy)"取消下载" else "稍后再说")}})
}
