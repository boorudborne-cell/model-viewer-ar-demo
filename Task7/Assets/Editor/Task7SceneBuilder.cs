using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.XR.Interaction.Toolkit;
using UnityEngine.XR.Interaction.Toolkit.Interactables;
using UnityEngine.XR.Interaction.Toolkit.Interactors;
using UnityEngine.XR.Interaction.Toolkit.Interactors.Visuals;
using WebXR;
using WebXR.InputSystem;
using Task7;

namespace Task7.EditorTools
{

    public static class Task7SceneBuilder
    {
        public const string ScenePath = "Assets/Scenes/WebARInteractionScene.unity";

        private const string ArtifactFolder = "Assets/Artifact";
        private const string ArtifactMaterialPath = ArtifactFolder + "/ArtifactMaterial.mat";
        private const string OutlineMaterialPath = ArtifactFolder + "/ArtifactOutline.mat";
        private const string LineMaterialPath = ArtifactFolder + "/InteractionLine.mat";
        private const string ControllerMaterialPath = ArtifactFolder + "/ControllerMaterial.mat";
        private const string ReticleMaterialPath = ArtifactFolder + "/SurfaceReticle.mat";

        [MenuItem("Task7/1. Создать сцену", false, 1)]
        public static void CreateSceneFromMenu()
        {
            CreateScene();
        }

        public static void CreateScene()
        {
            EnsureFolder("Assets/Scenes");
            EnsureFolder(ArtifactFolder);

            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            Material artifactMaterial = GetOrCreateArtifactMaterial();
            Material outlineMaterial = GetOrCreateOutlineMaterial();
            Material lineMaterial = GetOrCreateLineMaterial();
            Material controllerMaterial = GetOrCreateControllerMaterial();
            Material reticleMaterial = GetOrCreateReticleMaterial();

            // ---------- XR Rig ----------
            var rig = new GameObject("XR Rig");
            rig.AddComponent<WebXRManager>();
            rig.AddComponent<WebXRInputSystem>();        // bridge webxr-interactions → XRI
            rig.AddComponent<XRInteractionManager>();
            var diagnostics = rig.AddComponent<Task7Diagnostics>();

            var cameraOffset = new GameObject("Camera Offset");
            cameraOffset.transform.SetParent(rig.transform, false);

            var cameraGO = new GameObject("Main Camera");
            cameraGO.tag = "MainCamera";
            cameraGO.transform.SetParent(cameraOffset.transform, false);

            var camera = cameraGO.AddComponent<Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.02f, 0.03f, 0.06f, 1f);
            camera.nearClipPlane = 0.03f;
            camera.farClipPlane = 120f;
            camera.fieldOfView = 60f;

            cameraGO.AddComponent<AudioListener>();
            var webXRCamera = cameraGO.AddComponent<WebXRCamera>();
            cameraGO.AddComponent<WebXR.WebXRController>();
            var sessionController = cameraGO.AddComponent<WebXRSessionController>();
            sessionController.normalBackground = camera.backgroundColor;

            // В WebXR AR пакет выключает cameraMain и включает cameraARL. Без
            // назначенной AR-камеры не рендерится вообще ничего, поэтому
            // используем основную камеру как mono-камеру AR-сессии.
            AssignWebXRCamera(webXRCamera, camera);

            // ---------- Свет ----------
            var lightGO = new GameObject("Key Light");
            var keyLight = lightGO.AddComponent<Light>();
            keyLight.type = LightType.Directional;
            keyLight.intensity = 1.15f;
            keyLight.color = new Color(1f, 0.97f, 0.92f);
            lightGO.transform.rotation = Quaternion.Euler(45f, -30f, 0f);

            // ---------- Контроллеры (ray-интеракция на Quest/VR) ----------
            CreateController(rig.transform, ControllerInputBinder.Hand.Left, lineMaterial, controllerMaterial);
            CreateController(rig.transform, ControllerInputBinder.Hand.Right, lineMaterial, controllerMaterial);

            // ---------- Куб-артефакт ----------
            var artifact = GameObject.CreatePrimitive(PrimitiveType.Cube);
            artifact.name = "Artifact";
            artifact.transform.SetParent(rig.transform, false);
            artifact.transform.localScale = Vector3.one * 0.3f;

            var artifactRenderer = artifact.GetComponent<MeshRenderer>();
            artifactRenderer.sharedMaterial = artifactMaterial;
            artifactRenderer.shadowCastingMode = ShadowCastingMode.Off;
            artifactRenderer.receiveShadows = false;

            var anchor = artifact.AddComponent<ViewerSpaceAnchor>();
            anchor.viewer = cameraGO.transform;
            anchor.distance = 1.1f;
            anchor.verticalOffset = -0.12f;
            anchor.spinDegreesPerSecond = 18f;
            anchor.tiltDegrees = 28f;
            anchor.spinStartDegrees = 45f;

            // Контурный «hull»: тот же меш, чуть больше, материал с Cull Front.
            var outline = new GameObject("Outline");
            outline.transform.SetParent(artifact.transform, false);
            outline.transform.localScale = Vector3.one * 1.06f;
            var outlineFilter = outline.AddComponent<MeshFilter>();
            outlineFilter.sharedMesh = artifact.GetComponent<MeshFilter>().sharedMesh;
            var outlineRenderer = outline.AddComponent<MeshRenderer>();
            outlineRenderer.sharedMaterial = outlineMaterial;
            outlineRenderer.shadowCastingMode = ShadowCastingMode.Off;
            outlineRenderer.receiveShadows = false;

            var body = artifact.AddComponent<Rigidbody>();
            body.isKinematic = true;
            body.useGravity = false;
            body.interpolation = RigidbodyInterpolation.Interpolate;
            body.collisionDetectionMode = CollisionDetectionMode.ContinuousSpeculative;

            var grab = artifact.AddComponent<XRGrabInteractable>();
            grab.movementType = XRBaseInteractable.MovementType.Kinematic;
            grab.trackPosition = true;
            grab.trackRotation = true;
            // Масштаб меняет только PinchScaleGesture; иначе XRI и жест
            // борются за localScale и объект «залипает».
            grab.trackScale = false;
            grab.throwOnDetach = false;
            grab.useDynamicAttach = true;
            grab.snapToColliderVolume = true;

            var feedback = artifact.AddComponent<ArtifactInteractionFeedback>();
            feedback.anchor = anchor;
            feedback.outlineRenderer = outlineRenderer;
            feedback.baseColor = new Color(0.10f, 0.72f, 0.85f, 1f);

            var surfacePlacer = artifact.AddComponent<WebXRARSurfacePlacer>();
            surfacePlacer.xrRig = rig.transform;
            surfacePlacer.artifact = artifact.transform;
            surfacePlacer.viewerAnchor = anchor;
            surfacePlacer.feedback = feedback;
            surfacePlacer.reticleMaterial = reticleMaterial;
            surfacePlacer.autoStickOnFirstSurface = true;
            surfacePlacer.maxDragDistance = 8f;

            var surfaceTransformer = artifact.AddComponent<SurfaceSnapGrabTransformer>();
            surfaceTransformer.surfacePlacer = surfacePlacer;

            var pinch = artifact.AddComponent<PinchScaleGesture>();
            pinch.target = artifact.transform;
            pinch.anchor = anchor;
            pinch.surfacePlacer = surfacePlacer;
            pinch.minScale = 0.12f;
            pinch.maxScale = 0.5f;
            pinch.minViewerDistance = 1.0f;

            var reset = artifact.AddComponent<ArtifactReset>();
            reset.anchor = anchor;
            reset.scaler = pinch;
            reset.surfacePlacer = surfacePlacer;
            reset.resetLocalScale = Vector3.one * 0.3f;

            diagnostics.viewer = camera;
            diagnostics.artifact = artifact.transform;
            diagnostics.surfacePlacer = surfacePlacer;

            // ---------- Экранный луч для AR без контроллеров ----------
            var touchRayGO = new GameObject("Screen Touch Ray");
            touchRayGO.transform.SetParent(rig.transform, false);
            var touchRay = touchRayGO.AddComponent<XRRayInteractor>();
            touchRay.lineType = XRRayInteractor.LineType.StraightLine;
            touchRay.maxRaycastDistance = 10f;
            touchRay.enableUIInteraction = false;
            touchRay.hitClosestOnly = true;

            // Линию экранного луча не создаём: на телефоне она выглядит
            // как лишняя синяя стрелка от камеры к кубу.
            var touchDriver = touchRayGO.AddComponent<ScreenTouchRayDriver>();
            touchDriver.viewer = camera;
            touchDriver.artifact = reset;
            touchDriver.surfacePlacer = surfacePlacer;
            touchDriver.raycastMask = ~0;
            touchDriver.maxDistance = 10f;

            pinch.touchDriver = touchDriver;

            // ---------- Сохранение ----------
            EditorSceneManager.SaveScene(EditorSceneManager.GetActiveScene(), ScenePath);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            Debug.Log("[Task7] Scene created at " + ScenePath);
        }

        private static void CreateController(Transform parent, ControllerInputBinder.Hand hand,
            Material lineMaterial, Material controllerMaterial)
        {
            var go = new GameObject(hand + " Controller");
            go.transform.SetParent(parent, false);

#pragma warning disable 0618 // ActionBasedController сохраняет API, но помечен Obsolete в XRI 3.
            var controller = go.AddComponent<ActionBasedController>();
#pragma warning restore 0618

            var binder = go.AddComponent<ControllerInputBinder>();
            binder.hand = hand;

            var ray = go.AddComponent<XRRayInteractor>();
            ray.lineType = XRRayInteractor.LineType.StraightLine;
            ray.maxRaycastDistance = 10f;
            ray.enableUIInteraction = false;
            ray.hitClosestOnly = true;

            var line = go.AddComponent<LineRenderer>();
            SetupLineRenderer(line, lineMaterial);

            var visual = go.AddComponent<XRInteractorLineVisual>();
            SetupLineVisual(visual);

            var model = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            model.name = "Controller Visual";
            Object.DestroyImmediate(model.GetComponent<Collider>());
            model.transform.SetParent(go.transform, false);
            model.transform.localScale = Vector3.one * 0.035f;
            model.GetComponent<MeshRenderer>().sharedMaterial = controllerMaterial;

#pragma warning disable 0618
            controller.model = model.transform;
#pragma warning restore 0618
            controller.enableInputTracking = true;
            controller.enableInputActions = true;

            var gate = go.AddComponent<ControllerPresenceGate>();
            gate.controller = controller;
            gate.rayInteractor = ray;
            gate.lineVisual = visual;
            gate.lineRenderer = line;
            gate.model = model;

            // До появления реального трекинга контроллер не должен светить
            // лучом/моделью — на телефоне это выглядит как синяя стрелка.
            ray.enabled = false;
            visual.enabled = false;
            line.enabled = false;
            model.SetActive(false);
        }

        private static void SetupLineRenderer(LineRenderer line, Material material)
        {
            line.useWorldSpace = true;
            line.positionCount = 2;
            line.startWidth = 0.004f;
            line.endWidth = 0.004f;
            line.numCapVertices = 4;
            line.textureMode = LineTextureMode.Stretch;
            line.alignment = LineAlignment.View;
            line.sharedMaterial = material;
            line.shadowCastingMode = ShadowCastingMode.Off;
            line.receiveShadows = false;
        }

        private static void SetupLineVisual(XRInteractorLineVisual visual)
        {
            visual.lineWidth = 0.004f;
            visual.overrideInteractorLineLength = false;
            visual.autoAdjustLineLength = true;
            visual.stopLineAtFirstRaycastHit = true;

            var valid = new Gradient();
            valid.SetKeys(
                new[]
                {
                    new GradientColorKey(new Color(0.30f, 0.90f, 1f), 0f),
                    new GradientColorKey(new Color(0.55f, 0.70f, 1f), 1f)
                },
                new[] { new GradientAlphaKey(0.95f, 0f), new GradientAlphaKey(0.35f, 1f) });

            var invalid = new Gradient();
            invalid.SetKeys(
                new[]
                {
                    new GradientColorKey(new Color(0.85f, 0.85f, 0.90f), 0f),
                    new GradientColorKey(new Color(0.55f, 0.55f, 0.62f), 1f)
                },
                new[] { new GradientAlphaKey(0.55f, 0f), new GradientAlphaKey(0.15f, 1f) });

            visual.setLineColorGradient = true;
            visual.validColorGradient = valid;
            visual.invalidColorGradient = invalid;
        }

        private static void AssignWebXRCamera(WebXRCamera webXRCamera, Camera camera)
        {
            var serialized = new SerializedObject(webXRCamera);
            SerializedProperty main = serialized.FindProperty("cameraMain");
            SerializedProperty arLeft = serialized.FindProperty("cameraARL");
            SerializedProperty arRight = serialized.FindProperty("cameraARR");
            if (main != null) main.objectReferenceValue = camera;
            if (arLeft != null) arLeft.objectReferenceValue = camera;
            if (arRight != null) arRight.objectReferenceValue = null;
            serialized.ApplyModifiedPropertiesWithoutUndo();
        }

        private static Material GetOrCreateArtifactMaterial()
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(ArtifactMaterialPath);
            if (existing != null) return existing;

            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");

            var material = new Material(shader) { name = "ArtifactMaterial" };
            var baseColor = new Color(0.10f, 0.72f, 0.85f, 1f);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", baseColor);
            if (material.HasProperty("_Color")) material.SetColor("_Color", baseColor);
            if (material.HasProperty("_Metallic")) material.SetFloat("_Metallic", 0.55f);
            if (material.HasProperty("_Smoothness")) material.SetFloat("_Smoothness", 0.78f);
            if (material.HasProperty("_EmissionColor"))
            {
                material.EnableKeyword("_EMISSION");
                material.SetColor("_EmissionColor", baseColor * 0.25f);
                material.globalIlluminationFlags = MaterialGlobalIlluminationFlags.RealtimeEmissive;
            }
            material.enableInstancing = true;

            AssetDatabase.CreateAsset(material, ArtifactMaterialPath);
            return material;
        }

        private static Material GetOrCreateOutlineMaterial()
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(OutlineMaterialPath);
            if (existing != null) return existing;

            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Unlit/Color");

            var material = new Material(shader) { name = "ArtifactOutline" };
            var color = new Color(0.35f, 0.95f, 1f, 1f);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            // 1 = Cull Front: рисуем дальние грани чуть большего куба — остаётся контур.
            if (material.HasProperty("_Cull")) material.SetFloat("_Cull", 1f);
            if (material.HasProperty("_Surface")) material.SetFloat("_Surface", 0f);
            if (material.HasProperty("_ZWrite")) material.SetFloat("_ZWrite", 1f);

            AssetDatabase.CreateAsset(material, OutlineMaterialPath);
            return material;
        }

        private static Material GetOrCreateLineMaterial()
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(LineMaterialPath);
            if (existing != null) return existing;

            Shader shader = Shader.Find("Sprites/Default");
            if (shader == null) shader = Shader.Find("Universal Render Pipeline/Unlit");

            var material = new Material(shader) { name = "InteractionLine" };
            if (material.HasProperty("_Color")) material.SetColor("_Color", Color.white);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", Color.white);

            AssetDatabase.CreateAsset(material, LineMaterialPath);
            return material;
        }

        private static Material GetOrCreateControllerMaterial()
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(ControllerMaterialPath);
            if (existing != null) return existing;

            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Unlit/Color");

            var material = new Material(shader) { name = "ControllerMaterial" };
            var color = new Color(0.25f, 0.85f, 1f, 1f);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);

            AssetDatabase.CreateAsset(material, ControllerMaterialPath);
            return material;
        }

        private static Material GetOrCreateReticleMaterial()
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(ReticleMaterialPath);
            if (existing != null) return existing;

            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Unlit/Color");

            var material = new Material(shader) { name = "SurfaceReticle" };
            var color = new Color(0.18f, 0.96f, 0.72f, 1f);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            if (material.HasProperty("_Cull")) material.SetFloat("_Cull", 0f);

            AssetDatabase.CreateAsset(material, ReticleMaterialPath);
            return material;
        }

        private static void EnsureFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            Directory.CreateDirectory(path);
            AssetDatabase.Refresh();
        }
    }
}