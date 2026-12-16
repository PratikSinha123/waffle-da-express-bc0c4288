allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

// Flutter and the APK workflow look for the app output under ../build/app.
val flutterBuild = rootProject.layout.projectDirectory.dir("../build")
rootProject.layout.buildDirectory.set(flutterBuild)
subprojects {
    layout.buildDirectory.set(flutterBuild.dir(name))
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}

