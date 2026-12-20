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
import androidx.compose.foundation.gestures.*
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.*
import kotlin.math.round

@Composable fun Screen.Board(full:Boolean,dark:Boolean){
    var size by remember{mutableStateOf(IntSize.Zero)}
    var moving by remember{mutableStateOf<Block?>(null)}
    val original=remember(g){Layout(g)}
    val layout=remember(original,moving){moving?.let{m->Layout(g.copy(modules=g.modules.map{if(it.id==m.id)m else it}))}?:original}
    val density=LocalDensity.current.density
    val dot=MaterialTheme.colorScheme.onSurface.copy(alpha=.12f)
    fun frame()=original.frame(size.width.toFloat(),size.height.toFloat(),density*1.22f,vm.focus)
    fun tap(hit:Hit?){
        if(hit==null){vm.armed=null;vm.selected=null;return}
        pulse()
        when(hit.kind){
            "module"->module(g.modules.first{it.id==hit.id})
            "add"->port(g.modules.first{it.id==hit.id})
            "wire"->wire(g.wires.first{it.id==hit.id})
            "port"->{
                val a=vm.armed
                when{
                    a==null->vm.armed=hit.id
                    a==hit.id->vm.armed=null
                    else->runCatching{g.connect(a,hit.id,g.nextNumber())}.onSuccess{wire(it.wires.last(),true)}.onFailure{host.say(it.message.orEmpty())}
                }
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal=if(full)0.dp else 12.dp)
            .clip(RoundedCornerShape(if(full)0.dp else 20.dp)).background(MaterialTheme.colorScheme.surface.copy(alpha=.72f))) {
            Canvas(Modifier.fillMaxSize().onSizeChanged{size=it}
                .semantics{contentDescription="接线画布，${g.modules.size} 个模块，${g.wires.size} 条线"}
                .pointerInput(original,size){
                    awaitEachGesture {
                        val down=awaitFirstDown(false)
                        val start=vm.camera?:frame()
                        val hit=original.hit((down.position.x-start.x)/start.zoom,(down.position.y-start.y)/start.zoom)
                        var didMove=false
                        var long=false
                        var multi=false
                        var cancelled=false
                        val m=g.modules.find{it.id==hit?.id}
                        try {
                            while(true){
                                val event=if(!didMove && !long && m!=null)
                                    withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis){awaitPointerEvent()} else awaitPointerEvent()
                                if(event==null){long=true;moving=m;pulse();continue}
                                if(event.changes.any{it.isConsumed}){cancelled=true;break}
                                val active=event.changes.filter{it.pressed}
                                if(active.isEmpty())break
                                if(active.size>1){multi=true;moving=null}
                                val delta=active.first().position-down.position
                                if(!multi && !didMove && delta.getDistance()<viewConfiguration.touchSlop)continue
                                didMove=true
                                if(long && !multi && m!=null){
                                    fun snap(v:Float)=(round(v/8)*8).coerceIn(0f,100000f)
                                    moving=m.copy(x=snap(m.x+delta.x/start.zoom),y=snap(m.y+delta.y/start.zoom))
                                }else{
                                    val cam=vm.camera?:start
                                    val center=event.calculateCentroid(useCurrent=false)
                                    if(center!=Offset.Unspecified){
                                        val pan=event.calculatePan()
                                        val z=(cam.zoom*event.calculateZoom()).coerceIn(.0001f,density*4)
                                        vm.camera=Camera(center.x+pan.x-(center.x-cam.x)*z/cam.zoom,
                                            center.y+pan.y-(center.y-cam.y)*z/cam.zoom,z)
                                    }
                                }
                                event.changes.forEach{it.consume()}
                            }
                            if(!cancelled){
                                if(!didMove && !long)tap(hit)
                                else moving?.let{if(didMove){vm.camera=start;vm.commit(g.replace(it))}}
                            }
                        }finally{moving=null}
                    }
                }){
                val step=19.dp.toPx()
                var x=step/2
                while(x<size.width){var y=step/2;while(y<size.height){drawCircle(dot,.9.dp.toPx(),Offset(x,y));y+=step};x+=step}
                val cam=vm.camera?:frame()
                val c=drawContext.canvas.nativeCanvas
                c.save();c.translate(cam.x,cam.y);c.scale(cam.zoom,cam.zoom)
                layout.draw(c,prefs,dark,vm.armed,moving?.id?:vm.selected)
                c.restore()
            }
            if(g.modules.isEmpty())Column(Modifier.align(Alignment.Center).padding(12.dp),horizontalAlignment=Alignment.CenterHorizontally) {
                Icon(Icons.Outlined.AccountTree,null,Modifier.size(62.dp),tint=MaterialTheme.colorScheme.primary)
                Text("从一个模块开始",fontWeight=FontWeight.Bold,fontSize=20.sp)
                Text("选择常用模板，或导入电脑线束图",fontSize=13.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton({exchange()}){Text("导入线束 JSON")}
            }
            Row(Modifier.align(Alignment.TopStart).padding(5.dp)){
                Tool(Icons.Outlined.Undo,"撤销",vm.undo.isNotEmpty()){vm.travel(true);pulse()}
                Tool(Icons.Outlined.Redo,"重做",vm.redo.isNotEmpty()){vm.travel(false);pulse()}
            }
            Row(Modifier.align(Alignment.TopEnd).padding(5.dp)){
                Tool(Icons.Outlined.FitScreen,"适应画布"){vm.locate(null)}
                if(full)Tool(Icons.Outlined.FullscreenExit,"退出全屏"){fullscreen=false}
            }
            if(full)FloatingActionButton({addMenu()},Modifier.align(Alignment.BottomEnd).padding(12.dp),containerColor=MaterialTheme.colorScheme.primary){ Icon(Icons.Outlined.Add,"添加模块") }
            vm.armed?.let{key->
                Surface(Modifier.align(Alignment.BottomCenter).padding(8.dp),shape=CircleShape,color=MaterialTheme.colorScheme.primary){
                    Text("选择另一端  ·  点此取消",Modifier.clickable{vm.armed=null}.padding(12.dp))
                }
            }
        }
        if(!full){
            Row(Modifier.padding(horizontal=17.dp,vertical=10.dp),verticalAlignment=Alignment.CenterVertically){
                Column(Modifier.weight(1f)){
                    Text("${g.modules.size} 个模块  ·  ${g.wires.size} 条线",fontWeight=FontWeight.Medium)
                    Text("长按拖动 · 点接口连线",fontSize=12.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Button({addMenu()},Modifier.height(48.dp)){Icon(Icons.Outlined.Add,null);Text("添加模块")}
            }
        }
    }
}
