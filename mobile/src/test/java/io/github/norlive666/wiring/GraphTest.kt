package io.github.norlive666.wiring

import org.json.*
import org.junit.*
import org.junit.Assert.*
import java.io.File

fun example():Graph {
    val board=Block("H723 主控板",listOf(Port("CAN2"),Port("电源","out")),64f,64f)
    val right=Block("右轮电调",listOf(Port("CAN"),Port("电源","in")),64f,350f,binding="motors:1",identity="[2,513]")
    return Graph(listOf(board,right)).connect(board.ports[0].id,right.ports[0].id,"02")
        .connect(right.ports[1].id,board.ports[1].id,"P-01")
}
class GraphTest {
    @Test fun desktopRoundTrip(){
        val g=example()
        assertEquals(g,parseGraph(JSONObject(g.json().toString())))
        val w=Workspace(listOf(Project("轮腿",g),Project()),0,listOf(g.modules.first().fresh()),Options(colors=mapOf("can" to 4321)))
        assertEquals(w,restore(JSONObject(w.backup())))
        val root=File("build/interop/.vscode").apply{mkdirs()}
        File(root,"hardware-topology.json").writeBytes(w.bytes(Format.JSON))
        assertTrue(w.bytes(Format.CSV).decodeToString().contains("P-01"))
    }
    @Test fun verticalExportRebasesOnlyDesktopJson(){
        val base=example()
        val moved=base.copy(modules=base.modules.map{it.copy(y=it.y-1024f)})
        val w=Workspace(listOf(Project("上移",moved)))
        val bytes=w.bytes(Format.JSON)
        val imported=parseGraph(JSONObject(bytes.decodeToString()))
        assertEquals(base,imported)
        assertEquals(moved,restore(JSONObject(w.backup())).project.graph)
        val tall=moved.copy(modules=moved.modules.mapIndexed{i,m->if(i==1)m.copy(y=120000f) else m})
        assertEquals(listOf(0f,100000f),tall.forDesktop().modules.map{it.y})
        val dir=File("build/interop-up/.vscode").apply{mkdirs()}
        File(dir,"hardware-topology.json").writeBytes(bytes)
    }
    @Test fun rejectInvalidAndDuplicate(){
        val g=example();val a=g.modules.first();val b=g.modules.last()
        assertTrue(runCatching{g.connect(a.ports[0].id,b.ports[1].id,"3")}.isFailure)
        assertTrue(runCatching{g.connect(b.ports[0].id,a.ports[0].id,"4")}.isFailure)
        assertTrue(runCatching{g.copy(wires=g.wires.map{it.copy(number="1")}).check()}.isFailure)
        assertTrue(runCatching{parseGraph(g.json().put("version",2))}.isFailure)
        assertEquals("右轮电调 2",g.add(b).modules.last().name)
        assertNull(g.add(b).modules.last().binding)
        assertTrue(g.replace(b.copy(ports=emptyList())).wires.isEmpty())
    }
    @Test fun onlyAndroidReleases(){
        fun item(tag:String,version:String)=JSONObject().put("tag_name",tag).put("assets",JSONArray().put(JSONObject().put("state","uploaded").put("name","mcu-wiring-$version.apk").put("size",100)))
        val list=JSONArray().put(item("workbench-2.0.0","2.0.0")).put(item("wiring-android-1.10.0","1.10.0"))
            .put(item("wiring-android-1.11.0","1.11.0").put("prerelease",true))
        assertEquals("1.10.0",findRelease(list,"1.9.9")?.code)
        assertNull(findRelease(list,"1.10.0"))
    }
}
