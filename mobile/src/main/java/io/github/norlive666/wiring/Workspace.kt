package io.github.norlive666.wiring

import android.app.Application
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.room.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import org.json.JSONArray
import org.json.JSONObject

data class Project(val title:String="我的工程", val graph:Graph=Graph(), val id:String=id())
data class Options(val accent:Int=0x826CE5, val mode:Int=0, val haptic:Boolean=true, val awake:Boolean=true,
                   val colors:Map<String,Int> = emptyMap()) {
    fun color(type:String) = colors[type.lowercase()] ?: wireColors.entries.firstOrNull{it.key.equals(type,true)}?.value ?: 0x70849A
}
data class Workspace(val projects:List<Project> = listOf(Project()),val active:Int=0,val templates:List<Block> = emptyList(),val options:Options=Options()) {
    val project get()=projects[active]
    fun withProject(item:Project) = copy(projects=projects.toMutableList().apply{set(active,item)})
    fun backup():String {
        val prefs=JSONObject().put("accent",options.accent).put("mode",options.mode).put("awake",options.awake)
            .put("haptic",options.haptic).put("colors",JSONObject(options.colors))
        return JSONObject().put("wiringBackup",1).put("active",active).put("options",prefs)
            .put("templates",JSONArray(templates.map{it.json()}))
            .put("projects",JSONArray(projects.map{
                JSONObject().put("name",it.title).put("id",it.id).put("graph",it.graph.json())
            })).toString()
    }
}
fun restore(o:JSONObject):Workspace {
    require(o.getInt("wiringBackup")==1){"备份版本不支持"}
    val projects=o.getJSONArray("projects").objects{Project(label(it.getString("name")),parseGraph(it.getJSONObject("graph")),label(it.getString("id")))}
    val templates=o.getJSONArray("templates").objects{parseBlock(it).also{b->Graph(listOf(b)).check()}}
    val active=o.getInt("active")
    require(active in projects.indices && projects.distinctBy{it.id}.size==projects.size && projects.distinctBy{it.title}.size==projects.size){"备份工程无效"}
    val p=o.getJSONObject("options")
    val c=p.getJSONObject("colors")
    val prefs=Options(p.getInt("accent"),p.getInt("mode"),p.getBoolean("haptic"),p.getBoolean("awake"),
        c.keys().asSequence().associate{label(it,32) to c.getInt(it)})
    require(prefs.mode in 0..2 && (prefs.colors.values+prefs.accent).all{it in 0..0xffffff}){"备份颜色设置无效"}
    return Workspace(projects,active,templates,prefs)
}

// Keep each row well below the Android cursor window limit, even for multi-project backups.
@Entity data class Snapshot(@PrimaryKey val part:Int,val data:ByteArray)
@Dao abstract class Storage {
    @Query("SELECT * FROM Snapshot ORDER BY part") abstract fun read():List<Snapshot>
    @Query("DELETE FROM Snapshot") abstract fun clear()
    @Insert abstract fun insert(rows:List<Snapshot>)
    @Transaction open fun save(text:String) {
        val bytes=text.toByteArray()
        clear()
        insert((bytes.indices step 262144).map{Snapshot(it,bytes.copyOfRange(it,minOf(bytes.size,it+262144)))})
    }
    fun load():Workspace {
        val out=java.io.ByteArrayOutputStream()
        read().forEach{out.write(it.data)}
        return if(out.size()==0) Workspace() else restore(JSONObject(out.toString("UTF-8")))
    }
}
@Database(entities=[Snapshot::class],version=1,exportSchema=false)
abstract class WiringDb:RoomDatabase(){ abstract fun storage():Storage }

class Workbench(app:Application):AndroidViewModel(app) {
    private val db=Room.databaseBuilder(app,WiringDb::class.java,"wiring.db").build()
    private val saves=Channel<Workspace>(Channel.CONFLATED)
    var data by mutableStateOf(Workspace()); private set
    var ready by mutableStateOf(false)
    var failure by mutableStateOf("")
    var tab by mutableIntStateOf(0)
    var armed by mutableStateOf<String?>(null)
    var selected by mutableStateOf<String?>(null)
    var focus by mutableStateOf<String?>(null)
    var camera by mutableStateOf<Camera?>(null)
    val graph get()=data.project.graph
    val undo=mutableStateListOf<Graph>()
    val redo=mutableStateListOf<Graph>()
    init {
        reload()
        viewModelScope.launch {
            for (value in saves) try {
                withContext(Dispatchers.IO){db.storage().save(value.backup())}
                failure=""
            } catch(e:Exception){failure="自动保存失败，请重试或导出备份。"}
        }
    }
    override fun onCleared() {
        db.close()
        super.onCleared()
    }
    fun reload()=viewModelScope.launch {
        try { data=withContext(Dispatchers.IO){db.storage().load()}; ready=true; failure="" }
        catch(e:Exception){ failure="读取本地工程失败，请重试。" }
    }
    fun update(value:Workspace) { data=value; saves.trySend(value) }
    fun switch(value:Workspace) {
        undo.clear(); redo.clear(); camera=null; focus=null; armed=null; selected=null
        update(value); tab=0
    }
    fun create(title:String,graph:Graph=Graph()) {
        val name=label(title.trim())
        require(data.projects.none{it.title==name}){"工程名已存在"}
        switch(data.copy(projects=data.projects+Project(name,graph.check()),active=data.projects.size))
    }
    fun commit(next:Graph) {
        next.check()
        if (graph==next) return
        undo.add(graph)
        if(undo.size>50) undo.removeAt(0)
        redo.clear(); replace(next)
    }
    fun travel(back:Boolean) {
        val from=if(back) undo else redo
        if(from.isEmpty())return
        (if(back) redo else undo).add(graph)
        replace(from.removeAt(from.lastIndex))
    }
    private fun replace(next:Graph){
        selected=null;armed=null
        update(data.withProject(data.project.copy(graph=next)))
    }
    fun locate(key:String?) { tab=0; selected=key; focus=key; camera=null }
}
