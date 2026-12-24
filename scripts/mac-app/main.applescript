-- ClaudeTutor.app: opening it starts the app and its page, quitting it stops the app.
property projectFolder : "__PROJECT__"
property logFile : "$HOME/Library/Logs/ClaudeTutor.log"
global serverPid

on run
	set serverPid to ""
	startServer()
end run

-- Clicking the Dock icon while it's already running.
on reopen
	if isRunning() then
		if isReady() then open location pageAddress()
	else
		startServer()
	end if
end reopen

on idle
	if serverPid is not "" and not isRunning() then
		set serverPid to ""
		-- If the page still works, ClaudeTutor was already running somewhere else.
		if not isReady() then
			activate
			display dialog "ClaudeTutor stopped." & return & return & lastLines() buttons {"OK"} default button 1 with title "ClaudeTutor" with icon caution
		end if
		quit
	end if
	return 2
end idle

on quit
	-- The server and everything it started share one process group.
	if serverPid is not "" then
		try
			do shell script "kill -TERM -- -" & serverPid
		end try
	end if
	continue quit
end quit

-- start.command also opens the page once the server is ready.
on startServer()
	set startFile to quoted form of (projectFolder & "/start.command")
	set serverPid to do shell script "/usr/bin/perl -e 'setpgrp(0,0); exec @ARGV' /bin/zsh -l " & startFile & " > \"" & logFile & "\" 2>&1 < /dev/null & echo $!"
end startServer

on isRunning()
	try
		do shell script "kill -0 " & serverPid
		return true
	end try
	return false
end isRunning

on isReady()
	try
		do shell script "curl -sf -m 3 " & quoted form of (pageAddress() & "/api/status")
		return true
	end try
	return false
end isReady

on pageAddress()
	return "http://127.0.0.1:" & (do shell script "/usr/bin/plutil -extract port raw -o - " & quoted form of (projectFolder & "/settings.json"))
end pageAddress

on lastLines()
	try
		return do shell script "tail -n 8 \"" & logFile & "\""
	end try
	return ""
end lastLines
