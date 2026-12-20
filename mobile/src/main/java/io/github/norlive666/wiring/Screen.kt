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
import android.content.res.Configuration
import android.view.HapticFeedbackConstants
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.core.view.*

val tabs=listOf("接线","模块","线束","设置")
val icons=listOf(Icons.Outlined.AccountTree,Icons.Outlined.Widgets,Icons.Outlined.Cable,Icons.Outlined.Settings)
fun rgb(value:Int)=Color(value or 0xff000000.toInt())
class Screen(val host:MainActivity,val vm:Workbench){
    var modal by mutableStateOf<(@Composable ColumnScope.()->Unit)?>(null)
    var title by mutableStateOf("")
    var error by mutableStateOf("")
    var fullscreen by mutableStateOf(false)
    var settings by mutableStateOf("")
    val prefs get()=vm.data.options
    val g get()=vm.graph
    fun prefs(o:Options){vm.update(vm.data.copy(options=o))}
    fun pulse(){if(prefs.haptic)host.window.decorView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)}
    fun sheet(name:String,body:@Composable ColumnScope.()->Unit){
        modal=body; title=name; error=""
    }
    fun close(){modal=null;error=""}
    fun act(fn:()->Unit) {
        try{fn();pulse();close()}catch(e:IllegalArgumentException){error=e.message?:"请检查输入"}
    }
    fun confirm(name:String,detail:String,action:String="确认删除",fn:()->Unit)=sheet(name){
        Text(detail); Primary(action){act(fn)}
    }
    fun input(name:String,value:String,hint:String,fn:(String)->Unit)=sheet(name){
        var v by remember{mutableStateOf(value)}
        Field(hint,v){v=it}
        Primary("确定"){act{fn(label(v.trim()))}}
    }
}

@Composable fun Primary(text:String,action:()->Unit){
    Button(action,Modifier.fillMaxWidth().heightIn(min=50.dp)){Text(text,fontSize=16.sp)}
}
@Composable fun Field(hint:String,v:String,onValueChange:(String)->Unit) {
    OutlinedTextField(v,onValueChange,Modifier.fillMaxWidth(),label={Text(hint)},shape=RoundedCornerShape(16.dp),singleLine=true)
}
@Composable fun Tool(icon:ImageVector,desc:String,enabled:Boolean=true,fn:()->Unit) {
    FilledTonalIconButton(fn,enabled=enabled,colors=IconButtonDefaults.filledTonalIconButtonColors(
        containerColor=MaterialTheme.colorScheme.surface,contentColor=MaterialTheme.colorScheme.onSurface)){Icon(icon,desc)}
}
@Composable fun Tile(icon:ImageVector,title:String,sub:String="",color:Color=MaterialTheme.colorScheme.primary,
                     trailing:@Composable (RowScope.()->Unit)?=null,onClick:()->Unit) {
    Surface(onClick,Modifier.fillMaxWidth(),shape=RoundedCornerShape(19.dp),color=MaterialTheme.colorScheme.surface){
        Row(Modifier.padding(horizontal=15.dp,vertical=14.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(12.dp)){
            Icon(icon,null,tint=color)
            Column(Modifier.weight(1f)){
                Text(title,fontWeight=FontWeight.Medium,fontSize=16.sp,maxLines=2,overflow=TextOverflow.Ellipsis)
                if(sub.isNotBlank())Text(sub,fontSize=13.sp,color=MaterialTheme.colorScheme.onSurfaceVariant,maxLines=3,overflow=TextOverflow.Ellipsis)
            }
            if(trailing!=null)trailing() else Icon(Icons.Outlined.ChevronRight,null,tint=MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
@Composable fun Label(text:String)=Text(text,Modifier.padding(top=8.dp),fontWeight=FontWeight.Bold,color=MaterialTheme.colorScheme.primary)
@Composable fun FlowPage(body:@Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal=17.dp,vertical=10.dp),verticalArrangement=Arrangement.spacedBy(10.dp),content=body)
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun WiringApp(host:MainActivity,vm:Workbench){
    val s=remember{Screen(host,vm)}
    val opts=s.prefs
    val dark=opts.mode==1 || (opts.mode==2 && isSystemInDarkTheme())
    val raw=rgb(opts.accent)
    val accent=if(dark && raw.luminance()<.38f)lerp(raw,Color.White,.42f)
        else if(!dark && raw.luminance()>.40f)lerp(raw,Color.Black,.28f) else raw
    val colors=if(dark) darkColorScheme(primary=accent,background=Color(0xff151721),surface=Color(0xff222531),onSurface=Color(0xfff0f1fa))
        else lightColorScheme(primary=accent,background=Color(0xfff7f8fc),surface=Color.White,onSurface=Color(0xff24293b))
    val landscape=LocalConfiguration.current.orientation==Configuration.ORIENTATION_LANDSCAPE
    LaunchedEffect(landscape,vm.tab){s.fullscreen=landscape && vm.tab==0}
    val full=s.fullscreen && vm.tab==0
    val window=host.window
    SideEffect {
        val bars=WindowCompat.getInsetsController(window,window.decorView)
        bars.isAppearanceLightStatusBars=!dark;bars.isAppearanceLightNavigationBars=!dark
        bars.systemBarsBehavior=WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if(full)bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
        val flag=WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if(full && opts.awake)window.addFlags(flag) else window.clearFlags(flag)
    }
    BackHandler(vm.armed!=null || full || vm.tab!=0){
        when {vm.armed!=null ->vm.armed=null;full->s.fullscreen=false;s.settings!=""->s.settings="";else->vm.tab=0}
    }
    MaterialTheme(colorScheme=colors.copy(onPrimary=if(accent.luminance()>.33f)Color.Black else Color.White)){
        Surface(color=colors.background,modifier=Modifier.fillMaxSize()) {
            if(vm.ready){
                LaunchedEffect(Unit){host.updates.check(false)}
                Column(Modifier.background(Brush.verticalGradient(listOf(accent.copy(alpha=.15f),Color.Transparent),endY=with(LocalDensity.current){320.dp.toPx()}))
                    .then(if(full)Modifier.displayCutoutPadding() else Modifier.systemBarsPadding()).imePadding()) {
                    if(!full) s.Header()
                    Box(Modifier.weight(1f)){
                        AnimatedContent(vm.tab,transitionSpec={
                            (fadeIn(tween(180))+slideInVertically(tween(180)){it/30}) togetherWith fadeOut(tween(110))
                        },label="主导航"){tab->
                            when(tab){0->s.Board(full,dark);1->s.Modules();2->s.Wires();else->s.Settings()}
                        }
                    }
                    if(!full)Row(Modifier.fillMaxWidth().background(colors.surface).height(68.dp)){
                        tabs.forEachIndexed{i,t->
                            val color=if(vm.tab==i)accent else colors.onSurfaceVariant
                            Column(Modifier.weight(1f).fillMaxHeight().clickable{s.pulse();s.settings="";vm.tab=i},horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.Center){
                                Icon(icons[i],t,tint=color);Text(t,fontSize=12.sp,color=color)
                            }
                        }
                    }
                }
                s.ImportAndUpdates()
            }else Box(contentAlignment=Alignment.Center){CircularProgressIndicator()}
            if(vm.failure.isNotEmpty())AlertDialog(onDismissRequest={},text={Text(vm.failure)},confirmButton={TextButton({if(vm.ready)vm.update(vm.data) else vm.reload()}){Text("重试")}})
        }
        s.modal?.let{body->key(body){
            ModalBottomSheet(onDismissRequest=s::close,sheetState=rememberModalBottomSheetState(skipPartiallyExpanded=true),containerColor=colors.surface){
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start=19.dp,end=19.dp,bottom=26.dp).imePadding(),verticalArrangement=Arrangement.spacedBy(12.dp)){
                    Text(s.title,fontSize=21.sp,fontWeight=FontWeight.Bold)
                    body()
                    if(s.error.isNotBlank())Text(s.error,color=colors.error)
                }
            }
        }}
    }
}

@Composable fun Screen.Header(){
    Row(Modifier.fillMaxWidth().padding(horizontal=14.dp,vertical=10.dp),verticalAlignment=Alignment.CenterVertically){
        if(settings!="")Tool(Icons.Outlined.ArrowBack,"返回"){settings=""}
        Column(Modifier.weight(1f).clickable(enabled=vm.tab!=3){projects()}){
            Text(if(settings!="")settings else tabs[vm.tab],fontSize=if(settings!="")21.sp else 25.sp,fontWeight=FontWeight.Bold)
            if(vm.tab!=3)Text(vm.data.project.title+"  ▾",fontSize=13.sp,color=MaterialTheme.colorScheme.primary,maxLines=1,overflow=TextOverflow.Ellipsis)
        }
        if(vm.tab==0){
            Tool(Icons.Outlined.IosShare,"导入与导出"){exchange()}
            Tool(Icons.Outlined.Fullscreen,"全屏"){fullscreen=true}
        }
        if(vm.tab==1)Tool(Icons.Outlined.Add,"添加模块"){addBlankModule()}
        if(vm.tab==2)Tool(Icons.Outlined.IosShare,"导入与导出"){exchange()}
    }
}
