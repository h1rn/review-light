Option Explicit
Dim shell, files, root, command, result
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(WScript.ScriptFullName)
command = "node " & Chr(34) & root & "\scripts\open-pr.mjs" & Chr(34) & " --stop"
On Error Resume Next
result = shell.Run(command, 0, True)
If Err.Number <> 0 Or result <> 0 Then
  MsgBox "Could not stop review-light. Try again, or run node scripts/open-pr.mjs --stop from the project folder.", 48, "review-light"
Else
  shell.Run "node " & Chr(34) & root & "\scripts\open-demo.mjs" & Chr(34) & " --stop", 0, True
  MsgBox "The desktop review-light launcher is stopped.", 64, "review-light"
End If
