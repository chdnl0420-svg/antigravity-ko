Option Explicit

Dim shell, quote, command
Set shell = CreateObject("WScript.Shell")
quote = Chr(34)
command = quote & WScript.Arguments(0) & quote & " -NoProfile -NonInteractive -ExecutionPolicy Bypass -File " & quote & WScript.Arguments(1) & quote
WScript.Quit shell.Run(command, 0, True)
