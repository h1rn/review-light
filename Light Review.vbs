' Light Review: one double-click to open the local review launcher, or, if it
' is already running, to open it again or stop it. Runs without a console window.
Option Explicit
Dim shell, files, root, node, title, running, answer, result
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(WScript.ScriptFullName)
node = "node " & Chr(34) & root & "\scripts\"
title = "Light Review"

On Error Resume Next
running = shell.Run(node & "open-pr.mjs" & Chr(34) & " --status", 0, True)
If Err.Number <> 0 Then
  MsgBox "Could not start Light Review. Install Node.js 20 or newer and Git, then try again.", 48, title
  WScript.Quit 1
End If

If running = 0 Then
  answer = MsgBox("Light Review is already running." & vbCrLf & vbCrLf & _
    "Yes: open it in your browser" & vbCrLf & _
    "No: stop it" & vbCrLf & _
    "Cancel: do nothing", 3 + 32, title)
  If answer = 7 Then
    result = shell.Run(node & "open-pr.mjs" & Chr(34) & " --stop", 0, True)
    shell.Run node & "open-demo.mjs" & Chr(34) & " --stop", 0, True
    If result = 0 Then
      MsgBox "Light Review is stopped.", 64, title
    Else
      MsgBox "Could not stop Light Review. Try again, or run node scripts/open-pr.mjs --stop from the project folder.", 48, title
    End If
    WScript.Quit
  ElseIf answer <> 6 Then
    WScript.Quit
  End If
End If

' Opens the launcher, or reuses the running one. When it starts a new launcher
' this waits in the background until the launcher is stopped.
result = shell.Run(node & "open-pr.mjs" & Chr(34), 0, True)
If result <> 0 Then
  MsgBox "Could not start Light Review. Open 'Open review-light.cmd' in the project folder for the error and setup instructions.", 48, title
End If
