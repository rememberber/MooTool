"""Private one-shot loopback test. Never install the generated certificate."""
import pathlib,socket,ssl,sys
root=pathlib.Path(sys.argv[1])
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(root/'certificate.pem',root/'key.pem')
with socket.socket() as listener:
    listener.bind(('127.0.0.1',0))
    listener.listen(1)
    listener.settimeout(90)
    (root/'port').write_text(str(listener.getsockname()[1]))
    client,_=listener.accept()
    with client:
        client.settimeout(8)
        try:
            with context.wrap_socket(client,server_side=True) as tls:
                tls.recv(8192)
                (root/'result').write_text('UNEXPECTED_TLS_ACCEPTED\n')
                sys.exit(2)
        except ssl.SSLError:
            (root/'result').write_text('TLS_REJECTED_BEFORE_HTTP\n')
