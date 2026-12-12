Option Explicit
Dim shell, files, root, command, result
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(WScript.ScriptFullName)
command = "node " & Chr(34) & root & "\scripts\open-demo.mjs" & Chr(34)
On Error Resume Next
result = shell.Run(command, 0, True)
If Err.Number <> 0 Then
  MsgBox "Could not start review-light. Install Node.js 20 or newer and Git, then try again.", 48, "review-light"
ElseIf result <> 0 Then
  MsgBox "Could not start review-light. Open 'Open review-light.cmd' in the project folder for the error and setup instructions.", 48, "review-light"
End If
