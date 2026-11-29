# Задание 7 — WebAR: взаимодействие через XR Interaction Toolkit

Продолжение сцены из задания 6. В проекте подключены **XR Interaction Toolkit**
и bridge-пакет **WebXR Interactions** (`com.de-panther.webxr-interactions`) —
именно он связывает устройства `WebXRController` с XR Interaction Toolkit.
Куб-артефакт можно перетаскивать, масштабировать и сбрасывать; при наведении,
захвате и активации он подсвечивается.

## Что сделано

| Требование | Реализация |
|---|---|
| Использован XR Interaction Toolkit | `com.unity.xr.interaction.toolkit` **3.5.1**; в сцене `XRInteractionManager`, `XRGrabInteractable`, `XRRayInteractor`, `XRInteractorLineVisual`, `ActionBasedController` |
| Подключён и работает webxr-xrit-bridge | Вендорен пакет `Packages/com.de-panther.webxr-interactions` (WebXR Interactions 0.25.0); в сцене `WebXRInputSystem`, который создаёт Input System-устройства `WebXRController` для XRI |
| Перемещение объекта | `XRGrabInteractable` + `XRRayInteractor`: на контроллерах — ray-интеракция, на телефоне — экранный `ScreenTouchRayDriver` с `StartManualInteraction` |
| Масштабирование | `PinchScaleGesture`: pinch двумя пальцами; на десктопе — колесо мыши. `maxScale = 0.5`, дистанция до камеры не меньше 1 м |
| Визуальный отклик | `ArtifactInteractionFeedback`: смена `_BaseColor` и `_EmissionColor`, вспышка, контурная обводка (inverted hull) |
| FPS | `Task7Diagnostics.OnGUI` — небольшой счётчик в левом верхнем углу |
| WebGL + WebXR AR | Сборка WebGL с шаблоном WebXR2020 и прозрачной AR-камерой; сцена проверена в браузере |

## Структура Task7

```text
Task7/
├── Assets/
│   ├── Scripts/
│   │   ├── ViewerSpaceAnchor.cs          объект в viewer-space, Release/Reset
│   │   ├── WebXRSessionController.cs     AR-сессия, прозрачный фон, камера
│   │   ├── ScreenTouchRayDriver.cs       экранный луч и ручной захват
│   │   ├── ControllerInputBinder.cs      привязка ActionBasedController к WebXRController
│   │   ├── ControllerPresenceGate.cs     скрывает луч контроллера, пока нет трекинга
│   │   ├── ArtifactInteractionFeedback.cs подсветка, emission, контур, вспышка
│   │   ├── PinchScaleGesture.cs          pinch-масштаб и колесо мыши
│   │   ├── ArtifactReset.cs              сброс масштаба и возврат к камере
│   │   └── Task7Diagnostics.cs           логи XRI/bridge/камеры в WebGL-консоль
│   ├── Editor/
│   │   ├── Task7SceneBuilder.cs          меню Task7 → 1. Создать сцену
│   │   └── Task7Builder.cs               меню Task7 → 2. Собрать WebGL
│   ├── Scenes/WebARInteractionScene.unity
│   ├── Artifact/                         материалы куба, контура и линии
│   └── WebGLTemplates/WebXR2020/         страница с AR, подсказками и кнопкой сброса
├── Packages/
│   ├── manifest.json                     XRI 3.5.1 + webxr + webxr-interactions
│   ├── com.de-panther.webxr/             WebXR Export 0.25.0 (как в Task6)
│   └── com.de-panther.webxr-interactions/ bridge WebXR ↔ XR Interaction Toolkit
├── Build/WebGL/                          готовая сборка
└── screens/                              скриншоты (добавляются вручную)
```

## Как устроено взаимодействие

### Контроллеры (Quest/VR)

`ControllerInputBinder` создаёт `InputAction` с привязками к устройствам bridge:

```text
<XRController>{LeftHand}/pointerPosition
<XRController>{LeftHand}/pointerRotation
<XRController>{LeftHand}/trackingState
<XRController>{LeftHand}/triggerButton
```

`WebXRInputSystem` (bridge) получает данные от `WebXRManager` и регистрирует
устройства `WebXRController` в Input System. `ActionBasedController` двигает
GameObject контроллера, `XRRayInteractor` выполняет ray-интеракцию, а
`XRGrabInteractable` перемещает куб. Пока контроллер не отслеживается,
`ControllerPresenceGate` скрывает его луч и модель.

### Телефон в AR без контроллеров

`ScreenTouchRayDriver` каждый кадр ставит `XRRayInteractor` в позицию камеры и
направляет его в точку касания. По нажатию:

1. `Physics.Raycast` находит `XRGrabInteractable`;
2. вызывается `XRRayInteractor.StartManualInteraction(interactable)`;
3. при движении пальца луч меняет направление, и куб следует за ним;
4. при отпускании — `EndManualInteraction()`.

Два пальца переключают управление на `PinchScaleGesture`: масштаб считается
как отношение текущего расстояния между пальцами к начальному. Двойной тап
по пустому месту возвращает куб к камере.

### Обратная связь

`ArtifactInteractionFeedback` подписан на события `XRGrabInteractable`:

- `hoverEntered` — голубая подсветка, emission и контур;
- `selectEntered` — оранжевый цвет, вспышка, якорь viewer-space отпускается;
- `activated` — дополнительная вспышка;
- `selectExited` — возврат к базовому цвету.

Контур — второй mesh того же куба с масштабом 1.06 и материалом `Cull Front`.
Кнопка **«Сброс объекта»** на странице вызывает
`Artifact.ResetToViewer()` через `unityInstance.SendMessage`.

## Сборка

```bat
cd /d C:\Users\Asus\Desktop\Z\Task7
build.bat
```

Или в редакторе: **Task7 → 1. Создать сцену**, затем **Task7 → 2. Собрать WebGL**.

Требуется Unity `6000.6.7f1`, модуль WebGL Build Support и активная лицензия
Unity (при закрытом Unity Hub batch-сборка завершается кодом 198).

Настройки WebGL: `compressionFormat = Disabled`, `decompressionFallback = false`,
`threadsSupport = false`, шаблон `PROJECT:WebXR2020`, Linear color space,
HDR выключен для прозрачного AR-фона.

## Результат сборки

- `RESULT=Succeeded`, **0 ошибок**, 6 предупреждений (обселетные API XRI/Unity).
- Размер: **41,92 МБ** (`Build/WebGL/build-report.txt`).
- Проверено в Chromium (WebGL 2.0): сцена загружается, камера включена,
  `artifact.visible=True`, `WebXRManager` один, XRI Manager и bridge — OK.
- Проверены: перетаскивание мышью/лучом, pinch двумя касаниями, колесо мыши,
  кнопка сброса и двойной тап.
- WebXR AR на телефоне требует HTTPS и Chrome на Android с ARCore;
  в desktop-браузере `immersive-ar` недоступен, поэтому кнопка AR неактивна.

Публикация: после `git push` страница доступна по адресу

**https://boorudborne-cell.github.io/model-viewer-ar-demo/Task7/Build/WebGL/**

## Известные особенности

- **XRI 3.5.1, не 3.1/3.2.** В Unity 6000.6.7f1 старые версии XRI не компилируются:
  `TreeView`, `InstanceID` и `activeInstanceID` помечены как ошибки (`CS0619`).
  В 3.5.1 эти места уже переведены на `EntityId`.
- **Автозагрузка WebXR отключена.** `WebXRSettings.AutoLoadWebXRManager` и
  `AutoLoadWebXRInputSystem` выставлены в `false`: менеджер и bridge уже есть в сцене.
  Иначе создавался второй `WebXRManager` и отключал сценовый.
- **Камера принудительно включена.** `WebXRCamera` выключает `cameraMain` при
  переходе в VR/AR; в mono-AR используется та же камера как `cameraARL`.
  `WebXRSessionController` каждый кадр возвращает `camera.enabled = true`,
  иначе WebGL-сцена остаётся пустой.
- **Луч экранного касания не рисуется.** На телефоне он выглядел как лишняя
  синяя стрелка. Контроллерный луч включается только при реальном трекинге.
- **Pinch не конфликтует с XRI.** При старте жеста вызывается `CancelDrag()`,
  у `XRGrabInteractable` выключен `trackScale`, масштаб ограничен `0.5`,
  а объект не подпускается к камере ближе 1 м — иначе камера попадала внутрь
  коллайдера и перетаскивание переставало работать.
- iOS Safari не поддерживает `immersive-ar` WebXR; для iOS нужен другой путь
  (AR Quick Look / USDZ), это вне задания.

## Что сфотографировать (минимум)

Скриншоты кода — в IntelliJ IDEA (файл открывается с подсветкой и номерами строк)
или в Notepad. Сохранять в `Task7/screens/`.

1. `Packages/manifest.json`, строки **2–21** — одновременно видны
   `com.de-panther.webxr-interactions` и `com.unity.xr.interaction.toolkit`.
2. `Assets/Editor/Task7SceneBuilder.cs`, строки **50–95** — `WebXRInputSystem`,
   `XRInteractionManager`, создание левого/правого контроллера.
3. `Assets/Editor/Task7SceneBuilder.cs`, строки **120–180** — `XRGrabInteractable`,
   `ArtifactInteractionFeedback`, `Screen Touch Ray`.
4. `Assets/Scripts/ScreenTouchRayDriver.cs`, строки **152–170** —
   `StartManualInteraction` по касанию.
5. `Assets/Scripts/ArtifactInteractionFeedback.cs`, строки **60–150** —
   события hover/select, смена цвета и контура.
6. `Assets/Scripts/PinchScaleGesture.cs`, строки **40–80** — расчёт масштаба
   по расстоянию между пальцами.
7. `Assets/Scripts/ControllerInputBinder.cs`, строки **35–70** — привязки
   `pointerPosition`/`triggerButton` к `WebXRController`.

Дополнительно (по желанию): `Assets/Editor/Task7Builder.cs`, строки **130–180** —
настройки WebGL-сборки; и скриншот работающей страницы в браузере.