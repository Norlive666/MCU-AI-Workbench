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

fun Screen.addMenu()=sheet("添加模块"){
    Primary("＋  空白模块"){
        input("新建模块","","模块名称"){name->
            vm.commit(g.add(Block(name)))
            vm.locate(null)
        }
    }
    Label("常用模板")
    (vm.data.templates+builtin).forEach{m->
        Tile(Icons.Outlined.Memory,m.name,m.ports.joinToString(" · "){it.name}){copies(m)}
    }
}
fun Screen.copies(source:Block)=sheet("添加到「${vm.data.project.title}」"){
    var name by remember{mutableStateOf(source.name)}
    var count by remember{mutableStateOf("1")}
    Field("模块名称",name){name=it}
    Field("数量（1–50）",count){count=it}
    Text("同名模块自动编号。可在模块详情中调整接口。")
    Primary("添加模块"){
        act{
            val n=count.toIntOrNull()?:0
            require(n in 1..50){"数量应为 1～50"}
            vm.commit(g.add(source.copy(name=label(name.trim())),n))
            vm.locate(null)
        }
    }
}
fun Screen.module(m:Block)=sheet("模块详情"){
    var name by remember{mutableStateOf(m.name)}
    Field("模块名称",name){name=it}
    Primary("保存名称"){act{vm.commit(g.replace(m.copy(name=label(name.trim()))))}}
    m.binding?.let{Text("诊断绑定 · $it")}
    Label("接口 · 点按修改")
    m.ports.forEach{p->Tile(Icons.Outlined.Adjust,p.name,directions[p.kind]+" · "+p.type,rgb(prefs.color(p.type))){port(m,p)}}
    OutlinedButton({port(m)},Modifier.fillMaxWidth()){Text("＋ 添加接口")}
    Tile(Icons.Outlined.ContentCopy,"批量复制"){copies(m)}
    Tile(Icons.Outlined.BookmarkBorder,"保存为模板"){
        input("保存为模板",m.name,"模板名称"){n->
            require(vm.data.templates.none{it.name==n}){"模板名已经存在"}
            vm.update(vm.data.copy(templates=vm.data.templates+m.fresh(n)))
        }
    }
    TextButton({confirm("删除模块","将删除「${m.name}」和所有关联线束。"){
        vm.commit(g.copy(modules=g.modules-m).prune())
    }}){Text("删除模块",color=MaterialTheme.colorScheme.error)}
}
@Composable fun OptionsRow(values:List<String>,current:String,choose:(String)->Unit){
    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)){
        values.forEach{t->FilterChip(current==t,{choose(t)},{Text(t)})}
    }
}
fun Screen.port(m:Block,p:Port?=null)=sheet((if(p==null)"添加接口" else "编辑接口")+" · "+m.name){
    var kind by remember{mutableStateOf(p?.kind?:"signal")}
    var name by remember{mutableStateOf(p?.name?:"")}
    var type by remember{mutableStateOf(p?.type?:"CAN")}
    val fallback=if(kind=="signal")"信号线" else "电源"
    OptionsRow(directions.values.toList(),directions.getValue(kind)){value->
        kind=directions.entries.first{it.value==value}.key
        if(p==null && type in listOf("CAN","电源"))type=if(kind=="signal")"CAN" else "电源"
    }
    Field("接口名称（默认${fallback}）",name){name=it}
    Field("接口类型，可自定义",type){type=it}
    OptionsRow((wireColors.keys+g.types).toList(),type){type=it}
    Primary("保存接口"){act{
        val n=name.trim().ifEmpty{uniqueName(fallback,m.ports.filter{it.kind==kind && it.id!=p?.id}.map{it.name})}
        val value=Port(n,kind,type.trim(),p?.id?:id())
        vm.commit(g.replace(m.copy(ports=if(p==null)m.ports+value else m.ports.map{if(it==p)value else it})))
    }}
    if(p!=null)TextButton({confirm("删除接口","删除此接口也会移除关联线束。"){vm.commit(g.replace(m.copy(ports=m.ports-p)))}}){Text("删除接口")}
}
fun Screen.wire(w:Wire,new:Boolean=false)=sheet(if(new)"连接接口" else "编辑线束"){
    val a=g.ends.getValue(w.from);val b=g.ends.getValue(w.to)
    Text(a.title+"  →  "+b.title+"  ·  "+a.port.type)
    var number by remember{mutableStateOf(w.number)}
    Field("线束编号",number){number=it}
    Primary(if(new)"确认连接" else "保存编号"){act{
        val next=w.copy(number=number.trim())
        vm.commit(g.copy(wires=if(new) g.wires+next else g.wires.map{if(it==w)next else it}))
    }}
    if(!new)TextButton({confirm("断开线束","移除线束 ${w.number}，保留两端接口。","确认断开"){vm.commit(g.copy(wires=g.wires-w))}}){Text("断开连接")}
}

@Composable fun Screen.Modules()=FlowPage {
    Label("当前工程 · ${g.modules.size}")
    if(g.modules.isEmpty())Primary("添加模块"){addMenu()}
    g.modules.forEach{m->
        Tile(Icons.Outlined.Memory,m.name,"${m.ports.size} 个接口"+(m.binding?.let{" · $it"}?:""),trailing={
            IconButton({vm.locate(m.id)}){Icon(Icons.Outlined.MyLocation,"定位"+m.name)}
        }){module(m)}
    }
    Label("我的模板")
    if(vm.data.templates.isEmpty())Text("在模块详情中选「保存为模板」，即可跨工程使用。",fontSize=14.sp)
    vm.data.templates.forEach{t->Tile(Icons.Outlined.BookmarkBorder,t.name,"${t.ports.size} 个接口",trailing={
        IconButton({confirm("删除模板","已添加到工程的模块将保留。"){vm.update(vm.data.copy(templates=vm.data.templates-t))}}){Icon(Icons.Outlined.DeleteOutline,"删除模板")}
    }){copies(t)}}
    Label("常用模板")
    builtin.forEach{t->Tile(Icons.Outlined.Widgets,t.name,t.ports.joinToString(" · "){it.name}){copies(t)}}
}
@Composable fun Screen.Wires()=FlowPage {
    var query by remember{mutableStateOf("")}
    var filter by remember{mutableStateOf("全部")}
    Field("搜索线号、模块或接口",query){query=it}
    val types=g.wires.mapNotNull{g.ends[it.from]?.port?.type}.distinct()
    OptionsRow(listOf("全部")+types,filter){filter=it}
    val rows=g.wires.filter{w->
        val a=g.ends.getValue(w.from);val b=g.ends.getValue(w.to)
        (filter=="全部" || a.port.type==filter) && (w.number+" "+a.title+" "+b.title).contains(query.trim(),true)
    }
    Label("线束清单 · ${rows.size}")
    if(rows.isEmpty())Text(if(g.wires.isEmpty())"在画布上依次点两个接口，创建第一条线束。" else "没有匹配的线束")
    rows.forEach{w->
        val a=g.ends.getValue(w.from);val b=g.ends.getValue(w.to)
        Tile(Icons.Outlined.Cable,"#${w.number}  ·  ${a.port.type}",a.title+" → "+b.title,rgb(prefs.color(a.port.type)),{
            IconButton({vm.locate(w.id)}){Icon(Icons.Outlined.MyLocation,"定位线束"+w.number)}
        }){wire(w)}
    }
}
