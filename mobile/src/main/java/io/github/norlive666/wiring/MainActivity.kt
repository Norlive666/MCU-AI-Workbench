package io.github.norlive666.wiring

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.activity.viewModels
import androidx.compose.runtime.*
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import org.json.JSONObject
import java.io.File
import java.time.LocalDate

enum class Format(val label:String,val suffix:String,val mime:String){
    JSON("线束 JSON · 电脑插件","json","application/json"),
    CSV("线束清单 CSV","csv","text/csv"),
    PNG("完整接线图 PNG","png","image/png"),
    BACKUP("完整备份 · 所有工程","json","application/json")
}
fun Workspace.bytes(format:Format):ByteArray=when(format) {
    Format.JSON->project.graph.forDesktop().json().toString(2).toByteArray()
    Format.CSV->project.graph.csv().toByteArray()
    Format.PNG->Layout(project.graph).png(options)
    Format.BACKUP->backup().toByteArray()
}

class MainActivity: ComponentActivity() {
    val vm by viewModels<Workbench>()
    val updates by lazy { Updates(this) }
    var incoming by mutableStateOf<Workspace?>(null)
    var restoreAll by mutableStateOf(false)
    private val outbox get()=File(cacheDir,"outbox").apply{mkdirs()}
    private val staged get()=File(cacheDir,"pending-export")
    fun say(text:String) {Toast.makeText(this,text,Toast.LENGTH_SHORT).show()}
    private val save=registerForActivityResult(StartActivityForResult()){result->
        val uri=result.data?.data
        if(result.resultCode==RESULT_OK && uri!=null) io {
            withContext(Dispatchers.IO){
                require(uri.scheme=="content")
                checkNotNull(contentResolver.openOutputStream(uri,"wt")).use{stream->staged.inputStream().use{it.copyTo(stream)}}
            }
            say("文件已保存")
        }
    }
    val open=registerForActivityResult(OpenDocument()){uri->
        if(uri!=null)io {
            val (full,source)=withContext(Dispatchers.IO) {
                require(uri.scheme=="content")
                val out=java.io.ByteArrayOutputStream()
                checkNotNull(contentResolver.openInputStream(uri)).use{stream->
                    val buf=ByteArray(8192)
                    while(true) {
                        val n=stream.read(buf); if(n<0)break
                        require(out.size()+n<=16*1024*1024){"文件超过 16 MB，请选择线束或备份 JSON"}
                        out.write(buf,0,n)
                    }
                }
                val json=JSONObject(out.toString("UTF-8").removePrefix("\uFEFF"))
                if(json.has("wiringBackup"))true to restore(json)
                else false to Workspace(listOf(Project("导入的工程",parseGraph(json))))
            }
            restoreAll=full; incoming=source
        }
    }
    private fun io(fn:suspend ()->Unit) {
        lifecycleScope.launch {
            try{fn()}catch(e:Exception){say("文件操作失败："+(e.message?:"请选择有效的线束 JSON").take(110))}
        }
    }
    fun uri(file:File)=FileProvider.getUriForFile(this,packageName+".files",file)
    fun export(format:Format,share:Boolean) {
        val snapshot=vm.data
        val name=when(format){
            Format.JSON->"hardware-topology.json"
            Format.BACKUP->"MCU-Wiring-"+LocalDate.now()+".json"
            else->snapshot.project.title.replace(Regex("[^\\p{L}\\p{N}_-]"),"_")+"-"+LocalDate.now()+"."+format.suffix
        }
        io {
            val file=withContext(Dispatchers.IO){
                val destination=if(share)File(outbox,name) else staged
                destination.writeBytes(snapshot.bytes(format)); destination
            }
            if(share) {
                val intent=Intent(Intent.ACTION_SEND).setType(format.mime).putExtra(Intent.EXTRA_STREAM,uri(file))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                startActivity(Intent.createChooser(intent,"分享"+format.label))
            } else save.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).setType(format.mime)
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name))
        }
    }
    private val installPermission=registerForActivityResult(StartActivityForResult()){
        if(packageManager.canRequestPackageInstalls())updates.install() else say("未授权安装，可稍后重试")
    }
    fun install(file:File) {
        if(!packageManager.canRequestPackageInstalls()) {
            installPermission.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:$packageName")))
        } else startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri(file),"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window,false)
        setContent { WiringApp(this,vm) }
    }
}
