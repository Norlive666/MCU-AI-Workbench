package io.github.norlive666.wiring

import android.graphics.Bitmap
import org.json.JSONObject
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.room.Room
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[33],qualifiers="w390dp-h820dp-port-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WiringUiTest {
    @get:Rule val ui=createAndroidComposeRule<MainActivity>()
    private fun shot(name:String){
        val file=File("build/interop/$name.png")
        file.parentFile!!.mkdirs()
        ui.runOnIdle {
            val root=ui.activity.window.decorView
            val image=Bitmap.createBitmap(root.width,root.height,Bitmap.Config.ARGB_8888)
            root.draw(android.graphics.Canvas(image))
            file.outputStream().use{image.compress(Bitmap.CompressFormat.PNG,100,it)}
        }
    }
    @Test fun editAndFind(){
        val vm=ui.activity.vm
        ui.waitUntil(8000){vm.ready}
        ui.runOnIdle{vm.commit(example())}
        ui.waitForIdle()
        shot("canvas")
        ui.onNodeWithContentDescription("线束").performClick()
        ui.onNodeWithContentDescription("定位线束02").performClick()
        ui.runOnIdle{assertEquals(vm.graph.wires[0].id,vm.selected)}
        ui.onNodeWithContentDescription("全屏").performClick()
        ui.onNodeWithContentDescription("退出全屏").performClick()
        ui.onNodeWithContentDescription("模块").performClick()
        ui.onNodeWithText("常用模板").assertDoesNotExist()
        ui.onNodeWithContentDescription("添加模块").performClick()
        ui.runOnIdle{
            assertEquals(3,vm.graph.modules.size)
            assertEquals("模块 1",vm.graph.modules.last().name)
            assertTrue(vm.graph.modules.last().ports.isEmpty())
        }
        ui.onNodeWithContentDescription("设置").performClick()
        ui.onNodeWithText("显示与交互").performScrollTo().performClick()
        ui.onNodeWithText("深色").performClick()
        ui.runOnIdle{assertEquals(1,vm.data.options.mode)}
        ui.onNodeWithContentDescription("接线").performClick()
        ui.waitForIdle()
        shot("dark")
    }
    @Test fun tapAndDrag(){
        val vm=ui.activity.vm
        ui.waitUntil(8000){vm.ready}
        val g=example().copy(wires=emptyList())
        ui.runOnIdle{vm.commit(g)}
        fun board()=ui.onNodeWithContentDescription("接线画布",substring=true)
        fun point(x:Float,y:Float):Offset {
            val rect=board().fetchSemanticsNode().boundsInRoot
            val cam=Layout(vm.graph).frame(rect.width,rect.height,1.22f)
            return Offset(cam.x+x*cam.zoom,cam.y+y*cam.zoom)
        }
        val top=point(130f,135f);val bottom=point(130f,421f)
        board().performTouchInput{click(top)}
        ui.runOnIdle{assertEquals(g.modules[0].ports[0].id,vm.armed)}
        board().performTouchInput{click(bottom)}
        ui.onNodeWithText("确认连接").performClick()
        ui.runOnIdle{assertEquals(1,vm.graph.wires.size)}
        val handle=point(147f,90f)
        board().performTouchInput{down(handle);advanceEventTime(700);moveBy(Offset(22f,25f));up()}
        ui.runOnIdle{assertTrue(vm.graph.modules[0].x>64f)}
        ui.onNodeWithContentDescription("撤销").performClick()
        ui.runOnIdle{assertEquals(64f,vm.graph.modules[0].x)}
    }
    @Test fun blankAndSelectiveDisconnect(){
        val vm=ui.activity.vm
        ui.waitUntil(8000){vm.ready}
        ui.runOnIdle{vm.switch(Workspace())}
        ui.onNodeWithText("添加模块").performClick()
        ui.onNodeWithContentDescription("全屏").performClick()
        ui.onNodeWithContentDescription("添加模块").performClick()
        ui.onNodeWithContentDescription("退出全屏").performClick()
        ui.runOnIdle {
            assertEquals(listOf("模块 1","模块 2"),vm.graph.modules.map{it.name})
            assertTrue(vm.graph.ends.isEmpty())
        }
        val initial=example()
        val left=Block("左轮电调",listOf(Port("CAN")),420f,220f)
        val source=initial.modules.first().ports.first()
        val graph=initial.copy(modules=initial.modules+left).connect(source.id,left.ports.first().id,"03")
        ui.runOnIdle{vm.commit(graph)}
        ui.waitForIdle()
        shot("branches")
        val board=ui.onNodeWithContentDescription("接线画布",substring=true)
        fun tap(x:Float,y:Float) {
            val rect=board.fetchSemanticsNode().boundsInRoot
            val cam=Layout(vm.graph).frame(rect.width,rect.height,1.22f)
            board.performTouchInput{click(Offset(cam.x+x*cam.zoom,cam.y+y*cam.zoom))}
        }
        tap(515f,291f)
        tap(130f,135f)
        ui.runOnIdle{assertEquals(initial.wires,vm.graph.wires);assertNull(vm.armed)}
        ui.onNodeWithContentDescription("撤销").performClick()
        ui.runOnIdle{assertEquals(graph,vm.graph)}
        tap(130f,465f)
        tap(130f,179f)
        ui.runOnIdle{assertEquals(listOf("02","03"),vm.graph.wires.map{it.number})}
    }
    @Test fun dragPastBothVerticalEdges(){
        val vm=ui.activity.vm
        ui.waitUntil(8000){vm.ready}
        for(top in listOf(true,false)){
            val m=Block("主控",y=if(top)0f else 100000f)
            val graph=Graph(listOf(m))
            ui.runOnIdle{vm.switch(Workspace(listOf(Project(graph=graph))))}
            val board=ui.onNodeWithContentDescription("接线画布",substring=true)
            val rect=board.fetchSemanticsNode().boundsInRoot
            val cam=Layout(graph).frame(rect.width,rect.height,1.22f)
            val handle=Offset(cam.x+(m.x+100f)*cam.zoom,cam.y+(m.y+22f)*cam.zoom)
            val end=Offset(handle.x,if(top)14f else rect.height-14f)
            board.performTouchInput{
                down(handle);advanceEventTime(700);moveTo(end);advanceEventTime(300);up()
            }
            ui.runOnIdle{
                val expected=m.y+(end.y-handle.y)/cam.zoom
                val actual=vm.graph.modules.single().y
                assertTrue("edge scroll: $actual vs $expected",if(top)actual<expected-8 else actual>expected+8)
                assertEquals(vm.graph,restore(JSONObject(vm.data.backup())).project.graph)
            }
            ui.onNodeWithContentDescription("撤销").performClick()
            ui.runOnIdle{assertEquals(graph,vm.graph)}
        }
    }
    @Test fun storageAndImage(){
        val db=Room.inMemoryDatabaseBuilder(ui.activity,WiringDb::class.java).allowMainThreadQueries().build()
        val w=Workspace(listOf(Project("主控",example())))
        db.storage().save(w.backup())
        assertEquals(w,db.storage().load())
        db.close()
        val bytes=w.bytes(Format.PNG)
        assertEquals("PNG",String(bytes,1,3))
        File("build/interop").mkdirs()
        File("build/interop/wiring.png").writeBytes(bytes)
    }
}
