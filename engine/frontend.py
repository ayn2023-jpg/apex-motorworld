"""Grand Touring 1:1 launcher, pause screen, and instruments."""

from __future__ import annotations

from math import exp, sin
from time import perf_counter

from imgui_bundle import imgui as ui
from engine.version import VERSION
from engine.window_chrome import BUTTON_WIDTH, HEIGHT

from engine.paths import ASSETS
from engine.preferences import PRESETS
from world.data_streamer import LOCATIONS
from world.japan import REGIONS

TABS = ("World", "Garage", "Settings", "Online", "Updates")
INK = (0.031,0.046,0.055,1.0)
TEXT = (0.92,0.95,0.94,1.0)
MUTED = (0.55,0.65,0.66,1.0)
LIME = (0.95,0.83,0.61,1.0)
CLEAR = (0.,0.,0.,0.)
WINDOW_FLAGS = (ui.WindowFlags_.no_title_bar | ui.WindowFlags_.no_move | ui.WindowFlags_.no_resize |
                ui.WindowFlags_.no_saved_settings | ui.WindowFlags_.no_background)


def rgba(value):
    return ui.get_color_u32(ui.ImVec4(*value))


def point(x,y):
    return ui.ImVec2(x,y)


class Frontend:
    def __init__(self,game):
        self.game = game
        self.tab = "World"
        self.previous_tab = self.tab
        self.tab_switched = 0.
        self.title_inset = 0.
        io = ui.get_io()
        io.set_ini_filename(None)
        io.config_flags |= ui.ConfigFlags_.nav_enable_keyboard
        self.display = io.fonts.add_font_from_file_ttf(str(ASSETS/"barlow-condensed-800.ttf"),30.)
        self.body = io.fonts.add_font_from_file_ttf(str(ASSETS/"barlow-600.ttf"),19.)
        io.font_default = self.body
        style = ui.get_style()
        style.window_padding = point(0,0)
        style.frame_padding = point(12,8)
        style.item_spacing = point(10,10)
        style.frame_rounding = 4
        style.popup_rounding = 6
        style.grab_rounding = 3
        style.scrollbar_size = 10
        for token,value in {
            "text":TEXT, "text_disabled":MUTED, "border":(.17,.24,.26,.85),
            "window_bg":INK, "popup_bg":INK,
            "button":(.10,.16,.18,1.), "button_hovered":(.16,.25,.27,1.),
            "button_active":(.23,.34,.33,1.), "frame_bg":(.075,.11,.125,1.),
            "frame_bg_hovered":(.14,.22,.23,1.), "header":(.10,.16,.18,1.),
            "header_hovered":(.16,.25,.27,1.), "check_mark":LIME, "slider_grab":LIME,
            "nav_cursor":LIME, "tab":(.13,.22,.28,1.), "tab_selected":(.24,.39,.45,1.),
            "tab_hovered":(.30,.48,.53,1.),
        }.items():
            style.set_color_(getattr(ui.Col_,token),ui.ImVec4(*value))

    def text(self,draw,x,y,words,size=19,color=TEXT,display=False):
        draw.add_text(self.display if display else self.body,size,point(x,y),rgba(color),words)

    def button(self,label,x,y,width,height=44,selected=False):
        ui.set_cursor_screen_pos(point(x,y))
        if selected:
            for token,value in ((ui.Col_.button,LIME),(ui.Col_.button_hovered,(1.,.91,.74,1.)),
                                (ui.Col_.button_active,(.83,.68,.43,1.)),(ui.Col_.text,INK)):
                ui.push_style_color(token,ui.ImVec4(*value))
        hit = ui.button(label,point(width,height))
        if selected:
            ui.pop_style_color(4)
        return hit

    def draw(self):
        g = self.game
        g.updates.tick(automatic_checks=g.preferences.check_updates,
                       automatic_downloads=g.preferences.auto_install,in_menu=g.menu_open)
        if g.menu_open and g.updates.install_requested and g.updates.staged:
            if g.updates.restart():
                g.canvas.close()
                return
        size = ui.get_io().display_size
        w,h = size.x,size.y
        pad = max(20.,min(46.,w*.042))
        draw = ui.get_background_draw_list()
        self.title_inset = HEIGHT if g.chrome and g.chrome.enabled and not g.fullscreen else 0.
        if self.title_inset:
            self.window_bar(w,draw)
        if self.tab != self.previous_tab:
            self.previous_tab = self.tab
            self.tab_switched = perf_counter()
        fade = 1. if g.preferences.reduce_motion else 1.-.85*exp(-(perf_counter()-self.tab_switched)*14.)
        for x,y,tag in g.remote_tags:
            self.text(draw,x,y,tag,16)
        if not g.menu_open:
            if g.waiting_terrain:
                self.loading(draw,pad,pad+74,min(410,w-pad*2))
            if not g.hide_ui:
                self.hud(draw,w,h,pad)
            return

        dark = rgba((.023,.035,.042,.96))
        clear = rgba(CLEAR)
        draw.add_rect_filled_multi_color(point(0,0),point(w,h),dark,clear,clear,dark)
        draw.add_rect_filled_multi_color(point(0,0),point(w,130),dark,dark,clear,clear)
        draw.add_rect_filled_multi_color(point(0,h-175),point(w,h),clear,clear,dark,dark)
        draw.add_rect_filled(point(0,self.title_inset),point(w,self.title_inset+67),rgba((.024,.037,.044,.95)))
        draw.add_line(point(0,self.title_inset+67),point(w,self.title_inset+67),rgba((.25,.33,.34,.55)))
        self.mark(draw,pad,15+self.title_inset,36)
        self.text(draw,pad+44,17+self.title_inset,"GT 1:1",26,TEXT,True)
        if w>=1060:
            self.text(draw,w-pad-158,24+self.title_inset,f"v{VERSION}",15,MUTED)
        ui.set_next_window_pos(point(0,0))
        ui.set_next_window_size(size)
        ui.begin("##GT101-menu", flags=WINDOW_FLAGS | ui.WindowFlags_.no_scrollbar)
        tab_width = min(112.,(w-pad*2-130-(90 if w>=890 else 0))/len(TABS))
        if w>450:
            for i,tab in enumerate(TABS):
                if self.button(tab,pad+116+i*tab_width,12+self.title_inset,tab_width-6,42,tab==self.tab):
                    self.tab = tab
        else:
            ui.set_cursor_screen_pos(point(pad+100,16+self.title_inset))
            ui.set_next_item_width(w-pad*2-100)
            changed,index = ui.combo("##Page",TABS.index(self.tab),TABS)
            if changed:
                self.tab = TABS[index]
        if w>=1060 and g.updates.release and self.tab != "Updates":
            draw.add_circle_filled(point(pad+116+5*tab_width-13,21+self.title_inset),3.5,rgba(LIME))
        if w>=890 and self.button("Quit",w-pad-80,12+self.title_inset,80,42):
            g.canvas.close()
        if self.tab == "World":
            self.world_page(draw,w,h,pad)
        else:
            self.detail_page(draw,w,h,pad,fade)
        ui.end()

    def window_bar(self,w,draw):
        g = self.game
        ui.set_next_window_pos(point(0,0))
        ui.set_next_window_size(point(w,HEIGHT))
        ui.begin("##window-chrome",flags=WINDOW_FLAGS|ui.WindowFlags_.no_scrollbar)
        draw.add_rect_filled(point(0,0),point(w,HEIGHT),rgba((.047,.075,.105,.98)))
        draw.add_line(point(0,HEIGHT),point(w,HEIGHT),rgba((.32,.45,.52,.55)))
        self.text(draw,21,7,"Grand Touring 1:1",16,TEXT)
        for i,(label, action) in enumerate((("Minimize",g.chrome.minimize),("Maximize or restore",g.chrome.maximize),("Close",g.canvas.close))):
            x=w-10-(3-i)*BUTTON_WIDTH
            ui.set_cursor_screen_pos(point(x,3))
            clicked=ui.invisible_button(label,point(BUTTON_WIDTH-3,26))
            if ui.is_item_hovered() or ui.is_item_focused():
                fill=(.54,.18,.21,.94) if i==2 else (.20,.31,.39,.88)
                draw.add_rect_filled(point(x,3),point(x+BUTTON_WIDTH-3,29),rgba(fill),6.)
                ui.set_item_tooltip(label)
            center=x+(BUTTON_WIDTH-3)*.5
            color=rgba(TEXT)
            if i==0:
                draw.add_line(point(center-5,18),point(center+5,18),color,1.35)
            elif i==1:
                draw.add_rect(point(center-5,10),point(center+5,20),color,1.,1.35)
            else:
                draw.add_line(point(center-4,11),point(center+4,19),color,1.35)
                draw.add_line(point(center-4,19),point(center+4,11),color,1.35)
            if clicked:
                action()
        ui.end()

    def world_page(self,draw,w,h,pad):
        g = self.game
        title = "JAPAN" if g.japan_index is not None else "GRAND TOURING 1:1"
        location = g.location_name
        top = (94 if h < 590 else 122)+self.title_inset
        title_size = min(116.,max(53.,w*.066),h*.157)
        self.text(draw,pad,top,title,title_size,TEXT,True)
        self.text(draw,pad+4,top+title_size+4,location,23,TEXT)
        y = top+title_size+49
        if self.button("GT 1:1 World",pad,y,148,44,g.japan_index is None) and g.japan_index is not None:
            g.change_location(g.world_index)
        if self.button("Japan",pad+158,y,116,44,g.japan_index is not None) and g.japan_index is None:
            g.change_japan(0)
        ui.set_cursor_screen_pos(point(pad,y+57))
        choice_width = min(326.,w-pad*2)
        ui.set_next_item_width(choice_width)
        if g.japan_index is not None:
            changed, index = ui.combo("##Region",g.japan_index,[r["name"] for r in REGIONS])
            if changed:
                g.change_japan(index)
        else:
            changed, index = ui.combo("##Region",g.location,[row[0] for row in LOCATIONS]+["Custom coordinates"])
            if changed:
                if index < len(LOCATIONS):
                    g.change_location(index)
                else:
                    g.location = index
            if g.location == len(LOCATIONS):
                for label,field in (("Latitude","latitude"),("Longitude","longitude")):
                    ui.set_next_item_width(choice_width*.62)
                    _,value = ui.input_double(label,getattr(g,field),format="%.5f")
                    setattr(g,field,value)
                if ui.button("Travel") and -85<g.latitude<85 and -180<=g.longitude<=180:
                    g.load_location(len(LOCATIONS),g.latitude,g.longitude,None)
        bottom = h-83
        label = "Resume" if g.session_started else ("Fly" if g.kind=="plane" else "Drive")
        if g.recovery_message:
            self.text(draw,pad,h-166,g.recovery_message,16,LIME)
        if not g.ready or g.waiting_terrain:
            if w>=870 and h>=560 and not g.waiting_terrain:
                self.departure_panel(draw,w-pad-350,h*.33,350)
            else:
                self.loading(draw,pad,bottom,min(430,w-pad*2))
            failed = g.terrain_error or (g.waiting_terrain and bool(g.stream.errors))
            if failed and self.button("Try again",pad,bottom-52,112,44):
                g.retry_loading()
            if (failed or perf_counter()-g.load_started>12) and self.button("Play offline in Japan",pad+122,bottom-52,180,44):
                g.change_japan(0)
        elif self.button(label,pad,bottom,198,53,True):
            g.menu_open = False
            g.session_started = True
            g.camera_eye = g.camera_target = None
        if w>=870 and h>=560 and g.ready and not g.waiting_terrain:
            x=w-pad-350
            top=h*.33
            draw.add_rect_filled(point(x,top),point(x+350,top+188),rgba((.032,.058,.083,.97)),10.)
            draw.add_rect(point(x,top),point(x+350,top+188),rgba((.23,.38,.44,.9)),10.)
            draw.add_line(point(x+22,top+60),point(x+328,top+60),rgba((.25,.38,.43,.62)))
            title = "Flight session" if g.kind=="plane" else "Free drive"
            self.text(draw,x+22,top+14,title,30,TEXT,True)
            self.text(draw,x+22,top+73,g.location_name,20,TEXT)
            vehicle=g.sim.catalog[g.kind][g.model_index]["name"]
            self.text(draw,x+22,top+101,vehicle[:38],17,MUTED)
            if self.button("Open Garage",x+22,top+134,146,36):
                self.tab = "Garage"

    def detail_page(self,draw,w,h,pad,fade):
        g = self.game
        width = min(650. if self.tab=="Settings" else 485.,w-pad*2)
        height = max(132.,h-255-self.title_inset)
        top = 154+self.title_inset
        draw.add_rect_filled(point(pad,top),point(pad+width,h-81),rgba((.042,.077,.105,.92)),12.)
        draw.add_rect(point(pad,top),point(pad+width,h-81),rgba((.25,.40,.49,.76)),12.)
        draw.add_line(point(pad+17,top+1),point(pad+width-17,top+1),rgba((.45,.62,.68,.62)))
        self.text(draw,pad,90+self.title_inset,self.tab.upper(),52,TEXT,True)
        ui.set_cursor_screen_pos(point(pad+17,top+15))
        ui.push_style_var(ui.StyleVar_.alpha,fade)
        if ui.begin_child("##options",point(width-30,height)):
            ui.push_item_width(min(255.,width*.55))
            if self.tab == "Garage":
                self.garage()
            elif self.tab == "Settings":
                self.settings()
            elif self.tab == "Updates":
                self.update_page()
            else:
                g.multiplayer_ui()
                if g.checkout.configured:
                    g.checkout.poll()
                    ui.separator()
                    if not g.checkout.pro and g.checkout.pending is None and ui.button("Open Stripe Checkout"):
                        g.checkout.start()
                    if g.checkout.status:
                        ui.text_wrapped(g.checkout.status)
            ui.pop_item_width()
        ui.end_child()
        ui.pop_style_var()
        if self.button("Back to World",pad,h-66,190,41):
            self.tab = "World"

    def mark(self, draw, x, y, size):
        for coords,color in [
            ([(0,19),(19,2),(46,2),(37,9),(21,9),(11,19),(23,19),(18,25),(4,25)],LIME),
            ([(26,13),(52,13),(44,20),(36,20),(21,34),(11,34),(26,20),(18,20)],TEXT),
        ]:
            draw.add_concave_poly_filled([point(x+a*size/52,y+b*size/34) for a,b in coords],rgba(color))

    def departure_panel(self, draw, x, y, width):
        g = self.game
        tone = rgba((.039,.077,.107,.98))
        draw.add_rect_filled(point(x,y),point(x+width,y+260),tone,10.)
        draw.add_rect(point(x,y),point(x+width,y+260),rgba((.23,.38,.44,.9)),10.)
        self.text(draw,x+24,y+15,"PREPARING SESSION",27,TEXT,True)
        self.text(draw,x+25,y+52,g.location_name,17,MUTED)
        scene_ready = g.stream is not None
        terrain_ready = scene_ready and g.spawn_tile in g.terrain
        graphics_ready = terrain_ready and g.spawn_tile not in g.terrain_uploads
        milestones = ((scene_ready,"Open world data"),(terrain_ready,"Build terrain"),
                      (graphics_ready,"Prepare graphics"),(g.ready,"Load vehicle"))
        active = next((idx for idx,(done,_) in enumerate(milestones) if not done),None)
        for i,(done,label) in enumerate(milestones):
            cy = y+94+i*29
            color = LIME if done or i==active else MUTED
            if i==active and not g.preferences.reduce_motion and not g.terrain_error:
                alpha = .62+.38*sin(perf_counter()*4.)
                color = (*color[:3],alpha)
            draw.add_circle_filled(point(x+29,cy+8),4.,rgba(color))
            self.text(draw,x+46,cy,label,17,color)
        status = "Load failed. Choose Try again." if g.terrain_error else f"{int(perf_counter()-g.load_started)}s elapsed"
        self.text(draw,x+25,y+224,status,16,LIME if g.terrain_error else MUTED)

    def loading(self, draw, x, y, width):
        g = self.game
        waiting = g.spawn_tile not in g.terrain
        elapsed = perf_counter()
        if g.load_error:
            needed = g.load_error
        elif g.terrain_error or (g.waiting_terrain and g.stream and g.stream.errors):
            needed = "Terrain unavailable. Try again or change destination."
        elif g.waiting_terrain:
            needed = "Streaming the road ahead. Driving is paused."
        elif g.region_job:
            needed = "Opening Japan map data"
        elif waiting:
            needed = "Loading terrain"
        elif g.spawn_tile in g.terrain_uploads:
            needed = "Preparing terrain graphics"
        else:
            needed = "Preparing your vehicle"
        if not g.terrain_error and not g.waiting_terrain and elapsed-g.load_started>8:
            needed += f"   {int(elapsed-g.load_started)}s"
        draw.add_rect_filled(point(x,y),point(x+width,y+56),rgba((.04,.06,.09,.97)),5.)
        self.text(draw,x+15,y+10,needed,17)
        left = x+15
        span = width-30
        pulse = .5+.5*sin(elapsed*2.7)
        draw.add_line(point(left,y+42),point(left+span,y+42),rgba((.24,.31,.38,1.)),3.)
        if not g.terrain_error:
            start = left+(span-42)*(0. if g.preferences.reduce_motion else pulse)
            draw.add_line(point(start,y+42),point(start+42,y+42),rgba(LIME),3.)

    def update_page(self):
        g = self.game
        updater = g.updates
        ui.text_colored(ui.ImVec4(*LIME),f"Installed  v{VERSION}")
        if updater.release:
            ui.text(f"Available  v{updater.release.version}")
        ui.separator()
        ui.text_wrapped(updater.status if updater.enabled else "In-app updates are available in the Windows release.")
        if not updater.enabled:
            return
        if updater.staged:
            if ui.button("Install update and restart") and updater.restart():
                g.canvas.close()
        elif updater.pending and updater.operation == "download":
            received = updater.received
            length = updater.release.length
            ui.progress_bar(min(1.,received/length),point(-1,24),f"{received/1048576:.0f} / {length/1048576:.0f} MB")
            if updater.install_requested:
                ui.text_wrapped("The game will restart after verification while the menu is open.")
            if ui.button("Cancel download"):
                updater.cancel()
        elif updater.pending is None:
            if updater.release:
                if ui.button("Update and restart"):
                    updater.download(restart_when_ready=True)
                ui.same_line()
                if ui.button("Download only"):
                    updater.download()
            else:
                if ui.button("Check for updates"):
                    updater.check()
        ui.separator()
        changed,g.preferences.auto_install = ui.checkbox("Download and install on exit",g.preferences.auto_install)
        if changed:
            g.save_preferences()
        ui.text_wrapped("Automatic updates download in the menu and install when you quit.")

    def garage(self):
        g = self.game
        if g.japan_index is not None:
            ui.text_colored(ui.ImVec4(*MUTED),"Japan uses the original driving regions.")
        else:
            changed, kind = ui.combo("Mode",int(g.kind=="plane"),("Drive","Fly"))
            if changed:
                g.choose_vehicle(("car","plane")[kind],0)
        changed, index = ui.combo("Vehicle",g.model_index,[v["name"] for v in g.sim.catalog[g.kind]])
        if changed:
            g.choose_vehicle(g.kind,index)
        changed, camera = ui.combo("Camera",g.camera,g.camera_modes)
        if changed:
            g.camera = camera
            g.camera_eye = g.camera_target = None
        if g.kind=="car":
            _,g.apply_paint = ui.checkbox("Custom paint",g.apply_paint)
            if g.apply_paint:
                _,g.paint = ui.color_edit3("Paint",g.paint)
            ui.text_wrapped("W/S throttle and brake, A/D steer, Space handbrake, H park")
        else:
            ui.text_wrapped("W/S throttle, arrows pitch and bank, A/D rudder, G gear, F/V flaps")
        ui.text_wrapped("Esc menu, C camera, R reset, Tab HUD")

    def settings(self):
        g = self.game
        if ui.begin_tab_bar("##settings-tabs"):
            for label, panel in (("Display",self.graphics),("Gameplay",self.gameplay_settings),
                                 ("Audio",self.audio_settings),("Support",self.support_settings)):
                selected,_ = ui.begin_tab_item(label)
                if selected:
                    panel()
                    ui.end_tab_item()
            ui.end_tab_bar()
        ui.separator()
        if ui.button("Restore recommended settings"):
            from engine.preferences import Preferences
            g.preferences = Preferences()
            g.audio.volume = g.preferences.volume
            g.apply_preferences()
            g.save_preferences()

    def gameplay_settings(self):
        g = self.game
        config = g.preferences
        changed,config.metric = ui.checkbox("Metric instruments",config.metric)
        traffic,config.traffic = ui.checkbox("Road traffic",config.traffic)
        motion,config.reduce_motion = ui.checkbox("Reduce menu motion",config.reduce_motion)
        hud,config.telemetry = ui.checkbox("Show FPS during play",config.telemetry)
        if changed or traffic or motion or hud:
            g.save_preferences()
        ui.separator()
        ui.text_wrapped("Esc pauses. C changes camera. R resets the vehicle. Tab toggles the HUD.")

    def audio_settings(self):
        g = self.game
        changed,g.preferences.volume = ui.slider_float("Vehicle volume",g.preferences.volume,0.,1.)
        if changed:
            g.audio.volume = g.preferences.volume
        if ui.is_item_deactivated_after_edit():
            g.save_preferences()
        if g.audio.opening:
            ui.text("Connecting audio output")
        elif g.audio.device is None:
            ui.text_wrapped("No audio output is active. The game can still be played.")
            if ui.button("Retry audio"):
                g.audio.start()

    def support_settings(self):
        import os
        from engine.paths import STATE
        g = self.game
        ui.text(f"Version {VERSION}")
        ui.text_wrapped("After an unclean exit, the game opens with safer graphics settings.")
        changed,g.preferences.check_updates = ui.checkbox("Check for updates on startup",g.preferences.check_updates)
        if changed:
            g.save_preferences()
        if ui.button("Open diagnostics folder"):
            try:
                os.startfile(STATE)
            except (AttributeError,OSError):
                g.recovery_message = f"Diagnostics are stored in {STATE}"

    def graphics(self):
        g = self.game
        config = g.preferences
        names = tuple(PRESETS)
        changed,index = ui.combo("Quality",names.index(config.preset),names)
        if changed:
            config.preset = names[index]
            config.frame_limit = PRESETS[config.preset][-1]
            g.apply_preferences()
            g.save_preferences()
        caps = (30,60,90,120,144,240)
        changed,index = ui.combo("Frame-rate cap",caps.index(config.frame_limit),[f"{v} FPS" for v in caps])
        if changed:
            config.frame_limit = caps[index]
            g.apply_preferences()
            g.save_preferences()
        if ui.button("Windowed" if g.fullscreen else "Fullscreen"):
            g.toggle_fullscreen()
        scale,aa,_,_,_ = PRESETS[config.preset]
        info = g.pipeline.adapter.info
        ui.text_wrapped(f"{round(scale*100)}% render scale  /  FXAA {'on' if aa else 'off'}")
        ui.text_wrapped(f"{info['backend_type']} / {info['device']}")
        ui.text(f"{g.frame_rate:.0f} FPS")
        ui.separator()
        ui.text_wrapped("Balanced is recommended. Performance reduces render resolution and traffic load.")
        _,g.sun_angle = ui.slider_float("Sun elevation",g.sun_angle,.10,1.55)
        _,g.weather = ui.slider_float("Overcast",g.weather,0.,1.)

    def hud(self,draw,w,h,pad):
        g = self.game
        if not g.ready:
            self.text(draw,pad,pad,"Preparing terrain",21)
            return
        state = g.sim.state
        unit = "KT" if g.kind=="plane" else ("KM/H" if g.preferences.metric else "MPH")
        factor = 1.9438 if g.kind=="plane" else (3.6 if g.preferences.metric else 2.23694)
        speed = abs(state.get("indicated",state["v"]))*factor
        pad_top = pad+self.title_inset
        left,top = w-pad-236,h-pad-107
        draw.add_rect_filled(point(left,top),point(w-pad,h-pad),rgba((.024,.038,.045,.92)),5.)
        draw.add_rect_filled(point(left,top),point(left+4,h-pad),rgba(LIME),2.)
        self.text(draw,left+15,top+2,f"{speed:03.0f}",58,TEXT,True)
        self.text(draw,left+111,top+28,unit,15,MUTED)
        if g.kind=="plane":
            detail = f"{state['y']*3.28084:,.0f} FT   /   FLAPS {state['flapNotch']}"
            gauge = state["throttle"]
        else:
            gear = ("P" if state["parked"] else "R" if state["gear"]<0 else str(state["gear"]))
            detail = f"GEAR {gear}   /   {state['rpm']:,.0f} RPM"
            gauge = min(1.,state["rpm"]/g.spec["redline"])
        self.text(draw,left+15,top+65,detail,15,MUTED)
        draw.add_line(point(left+15,top+94),point(left+220,top+94),rgba((.21,.27,.28,1)),3.)
        draw.add_line(point(left+15,top+94),point(left+15+205*gauge,top+94),rgba(LIME),3.)
        self.text(draw,pad,pad_top,"GT 1:1",27,LIME,True)
        self.text(draw,pad,pad_top+32,g.location_name,18)
        if g.preferences.telemetry:
            self.text(draw,pad,pad+56,f"{g.frame_rate:.0f} FPS",15,MUTED)
        self.text(draw,pad,h-pad-27,"ESC Menu    C Camera    R Reset",16,MUTED)
