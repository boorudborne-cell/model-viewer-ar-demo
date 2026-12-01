# Практические работы по AR

## 1. Монета в 3D и AR

Открыть: https://boorudborne-cell.github.io/model-viewer-ar-demo/

`index.html` подключает `libs/model-viewer.min.js` и показывает `assets/models/Dollar-Coin.glb`. Атрибут `camera-controls` позволяет вращать модель, а `ar` и `ar-modes` включают AR на совместимом телефоне. На Android используется WebXR или Scene Viewer; на iPhone `model-viewer` создаёт USDZ из GLB для Quick Look. `spruit_sunrise_1k.hdr` освещает монету.

Монета взята с [RigModels](https://rigmodels.com/model.php?view=Dollar_Coin-3d-model__6DRTYIUE29U8TWBSK78PS2S3X&searchkeyword=money). В архиве указано **только личное использование**; текст лицензии лежит в `assets/models/LICENSE-Dollar-Coin.txt`.

## 2. Модель по плакату и маска на лице

Открыть: https://boorudborne-cell.github.io/model-viewer-ar-demo/task2/

- `task2/index.html` — выбор двух режимов и изображение-маркер.
- `task2/marker.html` — MindAR Image Tracking. `targets.mind` содержит признаки изображения `task2/assets/marker.png`. Когда камера узнаёт плакат, `mindar-image-target` показывает присланную 3D-модель `task2/assets/yarik-ps2.glb` поверх него.
- `task2/face.html` — MindAR Face Tracking. `mindar-face-target` прикрепляет маску к обнаруженному лицу. Для лица файл `targets.mind` не нужен.
- `task2/libs/` — локальные копии A-Frame и MindAR.

`targets.mind` скомпилирован из присланного плаката официальным компилятором MindAR. Присланная glTF-модель собрана в один GLB-файл с уменьшенной для телефона текстурой. GLB-маска — изогнутая поверхность с чёрно-белым изображением лица.

## 4. Размещение монеты через hit-test

Открыть: https://boorudborne-cell.github.io/model-viewer-ar-demo/task4/

`task4/index.html` — страница запуска AR. `task4/app.js` создаёт сцену Three.js, запрашивает сессию `immersive-ar` с функциями `hit-test` и `local-floor`, показывает кольцо на найденной поверхности и по каждому касанию добавляет новую монету `assets/models/Dollar-Coin.glb`. Монеты остаются на месте при движении камеры. Страница загружает компактный `task4/app.bundle.js`, собранный из `app.js` и локальной Three.js 0.180.0; исходники библиотеки и лицензия лежат в `task4/libs/`.

Логика маркера и размещения основана на [официальном примере Three.js](https://threejs.org/examples/webxr_ar_hittest.html).

Для этой работы нужен телефон и браузер с поддержкой WebXR hit-test. Откройте страницу по HTTPS, нажмите «Запустить AR», поводите камерой над полом или столом и коснитесь экрана, когда появится кольцо. Каждое касание ставит отдельную монету. На устройствах с поддержкой hit-test по касанию используется точка пальца; иначе — точка в центре экрана. Поиск поверхности выполняет WebXR на самом устройстве, поэтому его время зависит от телефона, освещения и видимых деталей поверхности.

## Курсовой проект: WebAR «Ожившие картины»

Открыть: https://boorudborne-cell.github.io/model-viewer-ar-demo/ozhivshie-kartiny/

WebAR-приложение для галереи: камера телефона распознаёт репродукцию картины и накладывает
поверх неё анимацию (туман, воду, искры), показывает карточку экспоната, аудиогид и делает снимок.
Коллекция из восьми работ: «Девятый вал» Айвазовского, «Послы» Гольбейна,
«Апофеоз войны» Верещагина, «Витязь на распутье» и «Богатыри» Васнецова,
«Пальцы вниз» Жерома, «Утро в сосновом лесу» Шишкина, «Две короны» Дикси.

- `ozhivshie-kartiny/` — исходники и собранные мишени (копия `Курс.Проект/Курс.Проект.код`).
- Мишени для демонстрации: `ozhivshie-kartiny/targets.html` и печатные листы A4 в `targets/print/`.
- Демо-режим без камеры: `ozhivshie-kartiny/ar.html?demo=1`.
- Подробности — в `ozhivshie-kartiny/README.md` и `ozhivshie-kartiny/docs/`.

## 7. WebAR + XR Interaction Toolkit

Открыть: https://boorudborne-cell.github.io/model-viewer-ar-demo/Task7/Build/WebGL/

`Task7/` — Unity-проект с **XR Interaction Toolkit 3.5.1** и bridge-пакетом
`com.de-panther.webxr-interactions` (WebXR Interactions). Куб можно тянуть
лучом контроллера или пальцем на экране (`StartManualInteraction`), масштаб —
pinch двумя пальцами, плюс подсветка/контур при наведении и захвате. Подробности,
устройство сцены и список кадров для скриншотов — в `Task7/README.md`.

## Проверка

Откройте страницы по HTTPS на телефоне и разрешите доступ к камере. Для режима маркера покажите плакат на другом экране или распечатайте его. Локально можно запустить `serve.bat` и открыть `http://localhost:8080/`, `http://localhost:8080/task2/` или `http://localhost:8080/task4/`.
